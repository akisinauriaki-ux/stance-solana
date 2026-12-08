import { useMemo, useRef, useState } from "react";
import { INITIAL_BANKROLL_E6, VAULT_SEEDS } from "../constants";
import { formatSolanaWalletError, getSolanaProvider } from "../lib/devnet";
import {
  activeRiskStake,
  computeCrowdTilt,
  computeThreeTierStrikes,
  computeTicketPayout,
  parseUsdInputToE6,
} from "../lib/math";
import type {
  AppMode,
  ArmedTicket,
  PayoutBreakdown,
  StanceMode,
  TierIndex,
  VaultPhase,
} from "../types";
import { useDevnetSync } from "./useDevnetSync";

export interface VaultRiskPools {
  yl: [bigint, bigint, bigint];
  ys: [bigint, bigint, bigint];
  nl: [bigint, bigint, bigint];
  ns: [bigint, bigint, bigint];
}

export interface StancePreview {
  dep: bigint;
  yesRallySpot: bigint;
  noCrashSpot: bigint;
  ifYes: PayoutBreakdown;
  ifNo: PayoutBreakdown;
}

type WalletActionState = "idle" | "connecting" | "signing";

export function useStanceCockpit() {
  const [mountUnixSec] = useState(() => Math.floor(Date.now() / 1000));
  const [appMode, setAppMode] = useState<AppMode>("DEMO");
  const [activeVaultId, setActiveVaultId] = useState<string>(VAULT_SEEDS[0]!.id);

  // Per-vault interactive probability (can drag slider to test live no-arbitrage pricing)
  const [probByVault, setProbByVault] = useState<Record<string, bigint>>(() =>
    Object.fromEntries(VAULT_SEEDS.map((v) => [v.id, v.defaultProbYesE6])),
  );
  const [phaseByVault, setPhaseByVault] = useState<Record<string, VaultPhase>>(() =>
    Object.fromEntries(VAULT_SEEDS.map((v) => [v.id, "OPEN" as VaultPhase])),
  );
  const [settlePctByVault, setSettlePctByVault] = useState<Record<string, number>>(() =>
    Object.fromEntries(VAULT_SEEDS.map((v) => [v.id, 18])),
  );

  // Builder controls
  const [stanceMode, setStanceMode] = useState<StanceMode>("DUAL");
  const [depositInput, setDepositInput] = useState("300");
  const [leverageBps, setLeverageBps] = useState<bigint>(50_000n);
  const [tier, setTier] = useState<TierIndex>(1);

  // Bankroll & multi-ticket portfolio (100% BigInt micro-USDC)
  const [freeUsdcE6, setFreeUsdcE6] = useState<bigint>(INITIAL_BANKROLL_E6);
  const [tickets, setTickets] = useState<ArmedTicket[]>([]);
  const nextPosIdRef = useRef<Record<string, number>>({});
  const [notice, setNotice] = useState<string | null>(null);

  // Live Solana Devnet telemetry & wallet
  const { devnet, syncing, syncDevnet, liveSpotE6 } = useDevnetSync();
  const [walletKey, setWalletKey] = useState<string | null>(null);
  const [walletAction, setWalletAction] = useState<WalletActionState>("idle");
  const [lastTxSig, setLastTxSig] = useState<string | null>(null);

  const walletBusy = walletAction === "connecting";
  const txBusy = walletAction === "signing";

  const activeVault = useMemo(
    () => VAULT_SEEDS.find((v) => v.id === activeVaultId) ?? VAULT_SEEDS[0]!,
    [activeVaultId],
  );

  const spotE6 = liveSpotE6(activeVault.assetPair, activeVault.defaultSpotE6);
  const probYesE6 = probByVault[activeVault.id] ?? activeVault.defaultProbYesE6;
  const vaultPhase = phaseByVault[activeVault.id] ?? "OPEN";
  const settleMovePct = settlePctByVault[activeVault.id] ?? 18;
  const priceDecimals = spotE6 >= 10_000_000_000n ? 0 : 2;

  const quotes = useMemo(
    () => computeThreeTierStrikes(spotE6, probYesE6),
    [spotE6, probYesE6],
  );
  const activeQuote = quotes[tier];

  const depositE6 = useMemo(() => parseUsdInputToE6(depositInput), [depositInput]);
  const depositValid = depositE6 > 0n && depositE6 <= freeUsdcE6;

  // Dynamic risk pools per vault (base seeded liquidity + ALL user-armed tickets in that vault)
  const poolsByVault = useMemo(() => {
    const map: Record<string, VaultRiskPools> = {};
    for (const v of VAULT_SEEDS) {
      map[v.id] = {
        yl: [...v.baseYesLongRiskE6],
        ys: [...v.baseYesShortRiskE6],
        nl: [...v.baseNoLongRiskE6],
        ns: [...v.baseNoShortRiskE6],
      };
    }
    for (const tk of tickets) {
      const entry = map[tk.vaultId];
      if (!entry) continue;
      const { riskE6 } = activeRiskStake(tk.depositE6, tk.leverageBps);
      if (tk.yesArmed) {
        if (tk.yesIsLong) entry.yl[tk.tier] += riskE6;
        else entry.ys[tk.tier] += riskE6;
      }
      if (tk.noArmed) {
        if (tk.noIsShort) entry.ns[tk.tier] += riskE6;
        else entry.nl[tk.tier] += riskE6;
      }
    }
    return map;
  }, [tickets]);

  const vaultPools = poolsByVault[activeVault.id]!;

  // Crowd-tilt match efficiency for the currently selected stance & tier
  const tilt = useMemo(() => {
    if (stanceMode === "DEFENSE") {
      return computeCrowdTilt(vaultPools.ns[tier], vaultPools.nl[tier]);
    }
    return computeCrowdTilt(vaultPools.yl[tier], vaultPools.ys[tier]);
  }, [stanceMode, vaultPools, tier]);

  // Poka-Yoke scenario preview (exact BigInt payouts for +22% YES rally & -20% NO crash)
  const preview = useMemo<StancePreview>(() => {
    const dep = depositE6 > 0n ? depositE6 : 300_000_000n;
    const { riskE6 } = activeRiskStake(dep, leverageBps);
    const yesRallySpot = (spotE6 * 122n) / 100n;
    const noCrashSpot = (spotE6 * 80n) / 100n;

    const yesArmed = stanceMode === "OFFENSE" || stanceMode === "DUAL";
    const noArmed = stanceMode === "DEFENSE" || stanceMode === "DUAL";

    const ifYes = computeTicketPayout({
      depositE6: dep,
      leverageBps,
      armedOnWinningBranch: yesArmed,
      isLongOnWinningBranch: true,
      strikeE6: activeQuote.yesStrikeE6,
      settlementPriceE6: yesRallySpot,
      longRiskPoolE6: vaultPools.yl[tier] + (yesArmed ? riskE6 : 0n),
      shortRiskPoolE6: vaultPools.ys[tier],
    });
    const ifNo = computeTicketPayout({
      depositE6: dep,
      leverageBps,
      armedOnWinningBranch: noArmed,
      isLongOnWinningBranch: false,
      strikeE6: activeQuote.noStrikeE6,
      settlementPriceE6: noCrashSpot,
      longRiskPoolE6: vaultPools.nl[tier],
      shortRiskPoolE6: vaultPools.ns[tier] + (noArmed ? riskE6 : 0n),
    });
    return { dep, yesRallySpot, noCrashSpot, ifYes, ifNo };
  }, [depositE6, leverageBps, spotE6, stanceMode, activeQuote, vaultPools, tier]);

  const handleConnectWallet = async () => {
    if (walletBusy) return;
    setWalletAction("connecting");
    setNotice(null);
    try {
      const provider = getSolanaProvider();
      if (!provider) {
        setNotice(
          "No Solana browser wallet found. Explore in Interactive Demo mode or install Phantom / Solflare.",
        );
        return;
      }
      const resp = await provider.connect();
      setWalletKey(resp.publicKey.toBase58());
    } catch (err) {
      setNotice(formatSolanaWalletError(err));
    } finally {
      setWalletAction("idle");
    }
  };

  const handleArmStance = async () => {
    setNotice(null);
    setLastTxSig(null);
    if (vaultPhase !== "OPEN") {
      setNotice("This vault is already resolved. Reset it or switch vaults to arm a new ticket.");
      return;
    }
    if (!depositValid) {
      setNotice("Enter a deposit greater than $0 and within your available USDC bankroll.");
      return;
    }

    const nextId = nextPosIdRef.current[activeVault.id] ?? 0;
    const yesArmed = stanceMode === "OFFENSE" || stanceMode === "DUAL";
    const noArmed = stanceMode === "DEFENSE" || stanceMode === "DUAL";
    let txSignature: string | undefined;

    if (appMode === "DEVNET") {
      if (!activeVault.devnetWritable) {
        setNotice(
          "This Devnet proof vault is already Settled ($650/$650 conserved). Select FOMC Hold or US CPI ≥3.1% to sign a live Devnet arm_stance TX, or switch to Interactive Demo.",
        );
        return;
      }
      const provider = getSolanaProvider();
      if (!provider) {
        setNotice(
          "No Solana wallet extension found. Install Phantom / Solflare for Devnet signing, or switch to Interactive Demo Mode.",
        );
        return;
      }
      let owner = walletKey;
      if (!owner) {
        try {
          const resp = await provider.connect();
          owner = resp.publicKey.toBase58();
          setWalletKey(owner);
        } catch (err) {
          setNotice(formatSolanaWalletError(err));
          return;
        }
      }
      const onChain = devnet?.vaultsByAddress[activeVault.stanceMarket];
      const expectedYesStrikeE6 = yesArmed
        ? (onChain?.yesStrikesE6[tier] ?? activeQuote.yesStrikeE6)
        : 0n;
      const expectedNoStrikeE6 = noArmed
        ? (onChain?.noStrikesE6[tier] ?? activeQuote.noStrikeE6)
        : 0n;

      setWalletAction("signing");
      try {
        const { buildAndSendArmStanceTx } = await import("../lib/solanaTx");
        txSignature = await buildAndSendArmStanceTx({
          provider,
          ownerBase58: owner,
          stanceMarketBase58: activeVault.stanceMarket,
          stanceVaultBase58: activeVault.stanceVault,
          positionId: (Math.floor(Date.now() / 1000) % 1_000_000) + nextId,
          depositE6,
          yesArmed,
          yesIsLong: true,
          yesTier: tier,
          yesLevBps: Number(leverageBps),
          expectedYesStrikeE6,
          noArmed,
          noIsShort: true,
          noTier: tier,
          noLevBps: Number(leverageBps),
          expectedNoStrikeE6,
        });
        setLastTxSig(txSignature);
        setNotice("Confirmed on Solana Devnet!");
      } catch (err) {
        setNotice(formatSolanaWalletError(err));
        return;
      } finally {
        setWalletAction("idle");
      }
    }

    nextPosIdRef.current[activeVault.id] = nextId + 1;

    const tk: ArmedTicket = {
      id: `${activeVault.id}-${nextId}-${Date.now()}`,
      positionId: nextId,
      vaultId: activeVault.id,
      mode: stanceMode,
      tier,
      leverageBps,
      depositE6,
      yesArmed,
      yesIsLong: true,
      noArmed,
      noIsShort: true,
      armedAtMs: Date.now(),
      yesStrikeE6: activeQuote.yesStrikeE6,
      noStrikeE6: activeQuote.noStrikeE6,
      claimed: false,
      txSignature,
    };

    setFreeUsdcE6((prev) => prev - depositE6);
    setTickets((prev) => [tk, ...prev]);
  };

  const handleDisarm = (id: string) => {
    const found = tickets.find((t) => t.id === id);
    if (!found) return;
    if ((phaseByVault[found.vaultId] ?? "OPEN") !== "OPEN") return;
    setTickets((prev) => prev.filter((t) => t.id !== id));
    setFreeUsdcE6((prev) => prev + found.depositE6);
  };

  const handleResolveVault = (outcome: "RESOLVED_YES" | "RESOLVED_NO") => {
    setPhaseByVault((prev) => ({ ...prev, [activeVault.id]: outcome }));
    setSettlePctByVault((prev) => ({
      ...prev,
      [activeVault.id]: outcome === "RESOLVED_YES" ? 22 : -20,
    }));
  };

  const handleResetDemo = () => {
    setTickets([]);
    setFreeUsdcE6(INITIAL_BANKROLL_E6);
    nextPosIdRef.current = {};
    setPhaseByVault(Object.fromEntries(VAULT_SEEDS.map((v) => [v.id, "OPEN" as VaultPhase])));
    setProbByVault(Object.fromEntries(VAULT_SEEDS.map((v) => [v.id, v.defaultProbYesE6])));
    setNotice(null);
  };

  const settlementPriceE6 = useMemo(() => {
    const factor = BigInt(100 + settleMovePct);
    const calc = (spotE6 * factor) / 100n;
    return calc > 0n ? calc : 1_000_000n;
  }, [spotE6, settleMovePct]);

  const totalLockedE6 = useMemo(
    () => tickets.reduce((acc, t) => acc + (t.claimed ? 0n : t.depositE6), 0n),
    [tickets],
  );

  return {
    mountUnixSec,
    appMode,
    setAppMode,
    activeVault,
    setActiveVaultId,
    probByVault,
    setActiveProbYesE6: (next: bigint) =>
      setProbByVault((prev) => ({ ...prev, [activeVault.id]: next })),
    phaseByVault,
    vaultPhase,
    settlePctByVault,
    settleMovePct,
    setActiveSettleMovePct: (next: number) =>
      setSettlePctByVault((prev) => ({ ...prev, [activeVault.id]: next })),
    stanceMode,
    setStanceMode,
    depositInput,
    setDepositInput,
    leverageBps,
    setLeverageBps,
    tier,
    setTier,
    freeUsdcE6,
    tickets,
    notice,
    lastTxSig,
    dismissNotice: () => {
      setNotice(null);
      setLastTxSig(null);
    },
    devnet,
    syncing,
    syncDevnet,
    liveSpotE6,
    walletKey,
    walletBusy,
    txBusy,
    spotE6,
    probYesE6,
    priceDecimals,
    quotes,
    depositE6,
    depositValid,
    poolsByVault,
    tilt,
    preview,
    settlementPriceE6,
    totalLockedE6,
    handleConnectWallet,
    handleArmStance,
    handleDisarm,
    handleResolveVault,
    handleResetDemo,
  };
}
