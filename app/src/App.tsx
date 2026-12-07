import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Shield,
  Swords,
  Trash2,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import {
  GITHUB_REPO_URL,
  INITIAL_BANKROLL_E6,
  LEVERAGE_OPTIONS_BPS,
  PM_AMM_PROGRAM_ID,
  STANCE_PROGRAM_ID,
  TIER_NAMES,
  VAULT_SEEDS,
  VERIFIED_DEVNET_PROOFS,
  shortenKey,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
} from "./constants";
import type {
  AppMode,
  ArmedTicket,
  DevnetSnapshot,
  StanceMode,
  TierIndex,
  VaultPhase,
} from "./types";
import {
  activeRiskStake,
  computeCrowdTilt,
  computeThreeTierStrikes,
  computeTicketPayout,
  formatBpsPct,
  formatExactUsdInput,
  formatProbPct,
  formatSignedUsdE6,
  formatUsdE6,
  parseUsdInputToE6,
} from "./lib/math";
import {
  fetchDevnetSnapshot,
  formatSolanaWalletError,
  getSolanaProvider,
} from "./lib/devnet";
import { LiveCountdown } from "./components/LiveCountdown";
import { NoArbCurveCard } from "./components/NoArbCurveCard";
import { RumorCrashCard } from "./components/RumorCrashCard";

export function App() {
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
  const [devnet, setDevnet] = useState<DevnetSnapshot | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [walletKey, setWalletKey] = useState<string | null>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const [txBusy, setTxBusy] = useState(false);
  const [lastTxSig, setLastTxSig] = useState<string | null>(null);
  const syncSeqRef = useRef(0);
  const syncAbortRef = useRef<AbortController | null>(null);

  const syncDevnet = useCallback(async () => {
    syncAbortRef.current?.abort();
    const ctrl = new AbortController();
    syncAbortRef.current = ctrl;
    const seq = ++syncSeqRef.current;
    setSyncing(true);
    try {
      const snap = await fetchDevnetSnapshot(ctrl.signal);
      if (seq === syncSeqRef.current && !ctrl.signal.aborted) {
        setDevnet(snap);
      }
    } catch {
      // Ignored if aborted by a newer refresh or component unmount.
    } finally {
      if (seq === syncSeqRef.current) {
        setSyncing(false);
      }
    }
  }, []);

  useEffect(() => {
    void syncDevnet();
    return () => {
      syncAbortRef.current?.abort();
    };
  }, [syncDevnet]);

  const activeVault = useMemo(
    () => VAULT_SEEDS.find((v) => v.id === activeVaultId) ?? VAULT_SEEDS[0]!,
    [activeVaultId],
  );

  const liveSpotE6 = useCallback(
    (pair: "SOL-USD" | "BTC-USD", fallback: bigint) => {
      if (pair === "SOL-USD" && devnet?.solUsdE6) return devnet.solUsdE6;
      if (pair === "BTC-USD" && devnet?.btcUsdE6) return devnet.btcUsdE6;
      return fallback;
    },
    [devnet],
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
    const map: Record<
      string,
      {
        yl: [bigint, bigint, bigint];
        ys: [bigint, bigint, bigint];
        nl: [bigint, bigint, bigint];
        ns: [bigint, bigint, bigint];
      }
    > = {};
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
  const preview = useMemo(() => {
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
    setWalletBusy(true);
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
      setWalletBusy(false);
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

      setTxBusy(true);
      try {
        const { buildAndSendArmStanceTx } = await import("./lib/solanaTx");
        txSignature = await buildAndSendArmStanceTx({
          provider,
          ownerBase58: owner,
          stanceMarketBase58: activeVault.stanceMarket,
          stanceVaultBase58: activeVault.stanceVault,
          positionId: Math.floor(Date.now() / 1000) % 1_000_000 + nextId,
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
        setTxBusy(false);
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

  const levLabel = `${Number(leverageBps) / 10_000}×`;
  const matchBarWidth = Math.max(4, Math.min(100, Number(tilt.primaryFillBps / 100n)));

  return (
    <div className="bg-stance-grid min-h-dvh w-full px-3 py-2 sm:px-5 sm:py-2.5">
      <div className="mx-auto flex max-w-7xl flex-col gap-2">
        {/* Single-Row Top Cockpit Header */}
        <header className="stance-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-teal-500/40 bg-teal-500/15 font-mono text-xs font-black text-teal-300">
                ST
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white">STANCE</h1>
                <p className="text-[10px] text-slate-400">Event-Contingent Solana Perps</p>
              </div>
            </div>

            {/* Multi-Vault Switcher */}
            <nav aria-label="Isolated event vaults" className="flex flex-wrap items-center gap-1.5">
              {VAULT_SEEDS.map((v) => {
                const isActive = v.id === activeVault.id;
                const vp = probByVault[v.id] ?? v.defaultProbYesE6;
                const count = tickets.filter((t) => t.vaultId === v.id).length;
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActiveVaultId(v.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? "border-teal-500/60 bg-teal-500/15 text-teal-100"
                        : "border-slate-800 bg-[#0b111b] text-slate-300 hover:border-slate-600 hover:text-white"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        isActive ? "bg-teal-400" : "bg-slate-500"
                      }`}
                    />
                    <span>{v.symbol}</span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {formatProbPct(vp)}
                    </span>
                    {count > 0 && (
                      <span className="rounded bg-slate-800 px-1 font-mono text-[10px] text-teal-300">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switch */}
            <div
              role="group"
              aria-label="Execution mode"
              className="inline-flex rounded-lg border border-slate-700 bg-[#0b111b] p-0.5 text-[10px] font-semibold"
            >
              <button
                type="button"
                aria-pressed={appMode === "DEMO"}
                onClick={() => setAppMode("DEMO")}
                className={`rounded-md px-2 py-1 transition-colors cursor-pointer ${
                  appMode === "DEMO"
                    ? "bg-teal-500/20 text-teal-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Interactive Demo
              </button>
              <button
                type="button"
                aria-pressed={appMode === "DEVNET"}
                onClick={() => setAppMode("DEVNET")}
                className={`rounded-md px-2 py-1 transition-colors cursor-pointer ${
                  appMode === "DEVNET"
                    ? "bg-blue-500/20 text-blue-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Devnet Wallet
              </button>
            </div>

            <button
              type="button"
              onClick={() => void syncDevnet()}
              disabled={syncing}
              aria-label="Refresh Solana Devnet telemetry"
              className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => void handleConnectWallet()}
              disabled={walletBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-slate-100 hover:border-slate-400 hover:bg-slate-800 cursor-pointer"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              {walletKey ? (
                <span className="font-mono">{shortenKey(walletKey)}</span>
              ) : (
                "Connect Wallet"
              )}
            </button>
          </div>
        </header>

        {/* Compact Bankroll & Market Telemetry Strip */}
        <div className="stance-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold text-white">{activeVault.title}</span>
            {devnet?.vaultsByAddress[activeVault.stanceMarket] && (
              <a
                href={solanaExplorerAddressUrl(activeVault.stanceMarket)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded border border-teal-500/30 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] text-teal-200 hover:underline"
              >
                Devnet {devnet.vaultsByAddress[activeVault.stanceMarket]!.phase} · TVL{" "}
                {formatUsdE6(devnet.vaultsByAddress[activeVault.stanceMarket]!.totalDepositedE6, 0)}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
            <span className="hidden text-slate-400 2xl:inline">{activeVault.question}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
            <span className="text-slate-400">
              Free USDC: <strong className="text-teal-300">{formatUsdE6(freeUsdcE6)}</strong>
            </span>
            <span className="text-slate-400">
              Locked: <strong className="text-white">{formatUsdE6(totalLockedE6)}</strong>
            </span>
            <span className="text-slate-400">
              {activeVault.assetPair.replace("-USD", "")} Spot:{" "}
              <strong className="text-white">{formatUsdE6(spotE6, priceDecimals)}</strong>
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#0b111b] px-2 py-0.5 text-slate-200">
              <Clock className="h-3 w-3 text-slate-400" aria-hidden="true" />
              GICOT <LiveCountdown targetUnixSec={mountUnixSec + activeVault.gicotOffsetSec} />
            </span>
          </div>
        </div>

        {notice && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span>{notice}</span>
              {lastTxSig && (
                <a
                  href={solanaExplorerTxUrl(lastTxSig)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-teal-300 underline"
                >
                  Explorer TX {shortenKey(lastTxSig, 6, 6)}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setNotice(null);
                setLastTxSig(null);
              }}
              aria-label="Dismiss notice"
              className="text-amber-300 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Main 2-Column Cockpit: Zone 1 (Left 42%) + Zone 2 (Right 58%) */}
        <main className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          {/* ZONE 1: ARM YOUR STANCE */}
          <section
            aria-label="Arm your stance ticket builder"
            className="stance-card flex flex-col justify-between gap-2.5 rounded-xl p-3.5 lg:col-span-5"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Arm Your Stance
                </h2>
                {stanceMode === "DUAL" && (
                  <span className="rounded border border-teal-400/40 bg-gradient-to-r from-teal-500/20 to-blue-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-100">
                    2× CAPITAL REUSE ACTIVE
                  </span>
                )}
              </div>

              {/* Stance Mode Selector */}
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Stance direction">
                <button
                  type="button"
                  aria-pressed={stanceMode === "OFFENSE"}
                  onClick={() => setStanceMode("OFFENSE")}
                  className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    stanceMode === "OFFENSE"
                      ? "border-teal-400 bg-teal-500/20 text-teal-100"
                      : "border-slate-800 bg-[#0b111b] text-slate-300 hover:border-teal-500/40"
                  }`}
                >
                  <Swords className="h-4 w-4 text-teal-400" aria-hidden="true" />
                  <span>Offense</span>
                  <span className="font-mono text-[10px] font-normal text-slate-400">YES Long</span>
                </button>

                <button
                  type="button"
                  aria-pressed={stanceMode === "DEFENSE"}
                  onClick={() => setStanceMode("DEFENSE")}
                  className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    stanceMode === "DEFENSE"
                      ? "border-blue-400 bg-blue-500/20 text-blue-100"
                      : "border-slate-800 bg-[#0b111b] text-slate-300 hover:border-blue-500/40"
                  }`}
                >
                  <Shield className="h-4 w-4 text-blue-400" aria-hidden="true" />
                  <span>Defense</span>
                  <span className="font-mono text-[10px] font-normal text-slate-400">NO Shield</span>
                </button>

                <button
                  type="button"
                  aria-pressed={stanceMode === "DUAL"}
                  onClick={() => setStanceMode("DUAL")}
                  className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    stanceMode === "DUAL"
                      ? "border-teal-400/80 bg-gradient-to-br from-teal-500/20 to-blue-500/20 text-white"
                      : "border-slate-800 bg-[#0b111b] text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <Zap className="h-4 w-4 text-teal-300" aria-hidden="true" />
                  <span>Dual</span>
                  <span className="font-mono text-[10px] font-normal text-slate-400">YES + NO</span>
                </button>
              </div>

              {/* Ticket Deposit */}
              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="ticket-deposit-input" className="font-medium text-slate-300">
                    Ticket Deposit (USDC)
                  </label>
                  <div className="flex items-center gap-1 font-mono text-[10px]">
                    {[
                      { label: "25%", num: 25n },
                      { label: "50%", num: 50n },
                      { label: "Max", num: 100n },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          const v = (freeUsdcE6 * p.num) / 100n;
                          setDepositInput(formatExactUsdInput(v));
                        }}
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-slate-300 hover:border-slate-500 hover:text-white cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div
                  className={`mt-1 flex items-center rounded-lg border bg-[#0b111b] px-3 py-2 ${
                    depositInput.trim() !== "" && !depositValid
                      ? "border-red-500/70"
                      : "border-slate-700"
                  }`}
                >
                  <span className="mr-1.5 font-mono text-sm text-slate-400">$</span>
                  <input
                    id="ticket-deposit-input"
                    type="text"
                    inputMode="decimal"
                    aria-invalid={depositInput.trim() !== "" && !depositValid}
                    value={depositInput}
                    onChange={(e) => setDepositInput(e.target.value)}
                    className="w-full bg-transparent font-mono text-base font-bold text-white tabular-nums"
                  />
                  <span className="font-mono text-xs text-slate-400">USDC</span>
                </div>
                {depositInput.trim() !== "" && !depositValid && (
                  <p role="alert" className="mt-1 text-[10px] text-red-300">
                    {depositE6 <= 0n
                      ? "Enter a positive USDC amount (e.g. 300 or 125.50)."
                      : `Exceeds available Free USDC (${formatUsdE6(freeUsdcE6)}).`}
                  </p>
                )}
                {stanceMode === "DUAL" && (
                  <p className="mt-1 text-[10px] text-teal-300">
                    One {formatUsdE6(depositE6 > 0n ? depositE6 : 0n)} deposit arms both mutually
                    exclusive YES &amp; NO plans — 100% solvent.
                  </p>
                )}
              </div>

              {/* Leverage Selector */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-300">Leverage (Capped)</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {LEVERAGE_OPTIONS_BPS.map((opt) => (
                    <button
                      key={opt.toString()}
                      type="button"
                      aria-pressed={leverageBps === opt}
                      onClick={() => setLeverageBps(opt)}
                      className={`rounded-md border px-3 py-1 font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                        leverageBps === opt
                          ? "border-teal-400 bg-teal-500/20 text-teal-100"
                          : "border-slate-800 bg-[#0b111b] text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      {Number(opt) / 10_000}×
                    </button>
                  ))}
                </div>
              </div>

              {/* 3-Tier Roth Strike Truncation */}
              <div>
                <div className="text-[11px] font-medium text-slate-300">
                  Strike Tier (3-Tier No-Arb Truncation)
                </div>
                <div className="mt-1 grid grid-cols-3 gap-1.5">
                  {quotes.map((q) => {
                    const active = q.tier === tier;
                    return (
                      <button
                        key={q.tier}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setTier(q.tier)}
                        className={`rounded-lg border p-2 text-left transition-colors cursor-pointer ${
                          active
                            ? "border-teal-400 bg-teal-500/15 text-white"
                            : "border-slate-800 bg-[#0b111b] text-slate-300 hover:border-slate-600"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>{q.name}</span>
                          <span className="font-mono text-[10px] text-slate-400">
                            {Number(q.deltaE6) / 10_000}%
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-teal-300 tabular-nums">
                          Y: {formatUsdE6(q.yesStrikeE6, priceDecimals)}
                        </div>
                        <div className="font-mono text-[10px] text-blue-300 tabular-nums">
                          N: {formatUsdE6(q.noStrikeE6, priceDecimals)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Crowd-Tilt Match Efficiency Bar */}
              <div className="stance-card-inset rounded-lg p-2.5">
                <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
                  <span className="text-slate-300">Crowd-Tilt Match Fill</span>
                  <span className="text-teal-300 font-semibold">
                    {formatBpsPct(tilt.primaryFillBps, 0)} matched
                    {tilt.tiltBonusBps > 0n
                      ? ` · +${formatBpsPct(tilt.tiltBonusBps, 1)} tilt`
                      : ""}
                  </span>
                </div>
                <svg
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="100" height="6" className="fill-slate-800" />
                  <rect
                    x="0"
                    y="0"
                    width={matchBarWidth}
                    height="6"
                    className={stanceMode === "DEFENSE" ? "fill-blue-400" : "fill-teal-400"}
                  />
                </svg>
              </div>

              {/* Poka-Yoke Plain-English Pre-Sign Card */}
              <div className="rounded-lg border border-slate-700/80 bg-[#080d16] p-3 text-[11px]">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-300">
                  Simulated Post-Settlement Payout Preview
                </div>
                <ul className="mt-1.5 space-y-1 text-slate-300 tabular-nums">
                  <li>
                    • Before news drops:{" "}
                    <strong className="text-teal-300">0% liquidation risk</strong> (dormant vault).
                  </li>
                  <li>
                    • If <strong className="text-teal-300">YES</strong> &amp; spot hits{" "}
                    <span className="font-mono">
                      {formatUsdE6(preview.yesRallySpot, priceDecimals)}
                    </span>
                    :{" "}
                    {stanceMode === "DEFENSE" ? (
                      <strong className="text-slate-100">
                        {formatUsdE6(preview.dep)} (100% auto-refund)
                      </strong>
                    ) : (
                      <strong className="text-teal-300">
                        {formatUsdE6(preview.ifYes.payoutE6)} (
                        {formatSignedUsdE6(preview.ifYes.payoutE6 - preview.dep)})
                      </strong>
                    )}
                  </li>
                  <li>
                    • If <strong className="text-blue-300">NO</strong> &amp; spot drops to{" "}
                    <span className="font-mono">
                      {formatUsdE6(preview.noCrashSpot, priceDecimals)}
                    </span>
                    :{" "}
                    {stanceMode === "OFFENSE" ? (
                      <strong className="text-slate-100">
                        {formatUsdE6(preview.dep)} (100% auto-refund)
                      </strong>
                    ) : (
                      <strong className="text-blue-300">
                        {formatUsdE6(preview.ifNo.payoutE6)} (
                        {formatSignedUsdE6(preview.ifNo.payoutE6 - preview.dep)})
                      </strong>
                    )}
                  </li>
                  <li>
                    • Max possible loss capped strictly to locked{" "}
                    <strong className="text-white">{formatUsdE6(preview.dep)}</strong> — zero margin
                    calls.
                  </li>
                </ul>
              </div>
            </div>

            {/* Single High-Prominence Primary CTA */}
            <button
              type="button"
              onClick={() => void handleArmStance()}
              disabled={!depositValid || vaultPhase !== "OPEN" || txBusy}
              className="w-full rounded-xl bg-teal-400 px-4 py-2.5 text-sm font-bold text-slate-950 transition-colors hover:bg-teal-300 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              {txBusy
                ? "Signing Devnet Transaction…"
                : vaultPhase !== "OPEN"
                  ? "Vault Resolved — Switch or Reset"
                  : `${appMode === "DEVNET" ? "Sign & " : ""}Arm ${stanceMode === "DUAL" ? "Dual" : stanceMode === "OFFENSE" ? "Offense" : "Defense"} Stance (${formatUsdE6(depositE6)} · ${levLabel})`}
            </button>
          </section>

          {/* ZONE 2: LIVE MARKET & PROOF */}
          <div className="flex flex-col gap-2.5 lg:col-span-7">
            <NoArbCurveCard
              assetSymbol={activeVault.assetPair.replace("-USD", "")}
              spotE6={spotE6}
              probYesE6={probYesE6}
              selectedTier={tier}
              onChangeProbYesE6={(next) =>
                setProbByVault((prev) => ({ ...prev, [activeVault.id]: next }))
              }
            />

            <RumorCrashCard depositE6={depositE6} leverageBps={leverageBps} />

            {/* Multi-Vault / Multi-Ticket Portfolio & Settlement Proof */}
            <section
              className="stance-card flex-1 rounded-xl p-3.5"
              aria-label="Armed stances and settlement simulator"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Armed Stance Tickets ({tickets.length})
                  </h2>
                  {vaultPhase !== "OPEN" && (
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        vaultPhase === "RESOLVED_YES"
                          ? "bg-teal-500/20 text-teal-300"
                          : "bg-blue-500/20 text-blue-300"
                      }`}
                    >
                      {activeVault.symbol}: {vaultPhase === "RESOLVED_YES" ? "YES WON" : "NO WON"}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleResolveVault("RESOLVED_YES")}
                    className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-[10px] font-semibold text-teal-200 hover:bg-teal-500/20 cursor-pointer"
                  >
                    Resolve YES
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolveVault("RESOLVED_NO")}
                    className="rounded-md border border-blue-500/40 bg-blue-500/10 px-2 py-1 text-[10px] font-semibold text-blue-200 hover:bg-blue-500/20 cursor-pointer"
                  >
                    Resolve NO
                  </button>
                  <button
                    type="button"
                    onClick={handleResetDemo}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-300 hover:border-slate-500 hover:text-white cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reset
                  </button>
                </div>
              </div>

              {vaultPhase !== "OPEN" && (
                <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-[#080d16] px-3 py-1.5 font-mono text-[11px] tabular-nums">
                  <label htmlFor="settle-slider" className="text-slate-300">
                    Settlement {activeVault.assetPair.replace("-USD", "")}:{" "}
                    <strong className="text-white">
                      {formatUsdE6(settlementPriceE6, priceDecimals)}
                    </strong>{" "}
                    ({settleMovePct >= 0 ? "+" : ""}
                    {settleMovePct}%)
                  </label>
                  <input
                    id="settle-slider"
                    type="range"
                    min={-40}
                    max={45}
                    step={1}
                    value={settleMovePct}
                    onChange={(e) =>
                      setSettlePctByVault((prev) => ({
                        ...prev,
                        [activeVault.id]: Number(e.target.value),
                      }))
                    }
                    className="h-1.5 flex-1 cursor-pointer accent-teal-400"
                  />
                </div>
              )}

              {tickets.length === 0 ? (
                <div className="mt-2 rounded-lg border border-dashed border-slate-800 bg-[#080d16] px-4 py-3.5 text-center text-xs text-slate-400">
                  No tickets armed yet. Click{" "}
                  <strong className="text-teal-300">Arm Dual Stance</strong> on the left to lock
                  your first multi-vault ticket (e.g. $300 on FOMC Hold, $200 on US CPI).
                </div>
              ) : (
                <div className="mt-2.5 space-y-1.5">
                  {tickets.map((tk) => {
                    const v = VAULT_SEEDS.find((x) => x.id === tk.vaultId) ?? activeVault;
                    const ph = phaseByVault[tk.vaultId] ?? "OPEN";
                    const vSpot = liveSpotE6(v.assetPair, v.defaultSpotE6);
                    const vMove = settlePctByVault[tk.vaultId] ?? 0;
                    const vSettle = (vSpot * BigInt(100 + vMove)) / 100n;
                    const payout =
                      ph === "OPEN"
                        ? null
                        : computeTicketPayout({
                            depositE6: tk.depositE6,
                            leverageBps: tk.leverageBps,
                            armedOnWinningBranch: ph === "RESOLVED_YES" ? tk.yesArmed : tk.noArmed,
                            isLongOnWinningBranch:
                              ph === "RESOLVED_YES" ? tk.yesIsLong : !tk.noIsShort,
                            strikeE6: ph === "RESOLVED_YES" ? tk.yesStrikeE6 : tk.noStrikeE6,
                            settlementPriceE6: vSettle > 0n ? vSettle : 1_000_000n,
                            longRiskPoolE6:
                              ph === "RESOLVED_YES"
                                ? poolsByVault[v.id]!.yl[tk.tier]
                                : poolsByVault[v.id]!.nl[tk.tier],
                            shortRiskPoolE6:
                              ph === "RESOLVED_YES"
                                ? poolsByVault[v.id]!.ys[tk.tier]
                                : poolsByVault[v.id]!.ns[tk.tier],
                          });

                    return (
                      <div
                        key={tk.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0b111b] px-3 py-2 font-mono text-[11px] tabular-nums"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-slate-400">#{tk.positionId}</span>
                          <span className="font-sans font-semibold text-white">{v.symbol}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              tk.mode === "OFFENSE"
                                ? "bg-teal-500/20 text-teal-300"
                                : tk.mode === "DEFENSE"
                                  ? "bg-blue-500/20 text-blue-300"
                                  : "bg-slate-800 text-teal-200"
                            }`}
                          >
                            {tk.mode} · {TIER_NAMES[tk.tier]} · {Number(tk.leverageBps) / 10_000}×
                          </span>
                          <span className="text-slate-200">{formatUsdE6(tk.depositE6)}</span>
                          {tk.txSignature && (
                            <a
                              href={solanaExplorerTxUrl(tk.txSignature)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10px] text-teal-300 hover:underline"
                            >
                              TX <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {payout ? (
                            <span
                              className={
                                payout.isDeadRefund
                                  ? "text-slate-200"
                                  : payout.payoutE6 >= tk.depositE6
                                    ? "font-semibold text-teal-300"
                                    : "font-semibold text-blue-300"
                              }
                            >
                              {formatUsdE6(payout.payoutE6)}{" "}
                              <span className="text-[10px] text-slate-400">
                                ({payout.isDeadRefund
                                  ? "100% dead-branch refund"
                                  : formatSignedUsdE6(payout.payoutE6 - tk.depositE6)})
                              </span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleDisarm(tk.id)}
                              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:border-slate-500 hover:text-white cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" /> Disarm
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </main>

        {/* Bottom Proof Telemetry Bar */}
        <footer className="stance-card flex flex-col gap-1.5 rounded-xl px-4 py-2 font-mono text-[10px] text-slate-400 tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={solanaExplorerAddressUrl(PM_AMM_PROGRAM_ID)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-teal-300 hover:underline"
              >
                pm-AMM: {shortenKey(PM_AMM_PROGRAM_ID)}
                {devnet?.pmAmmMarketCount !== null && devnet?.pmAmmMarketCount !== undefined
                  ? ` (${devnet.pmAmmMarketCount.toLocaleString()} mkts)`
                  : ""}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
              <a
                href={solanaExplorerAddressUrl(STANCE_PROGRAM_ID)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-blue-300 hover:underline"
              >
                Stance: {shortenKey(STANCE_PROGRAM_ID)} (DEVNET LIVE · Pyth v2)
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
              {devnet?.slot && <span>Devnet Slot #{devnet.slot.toLocaleString()}</span>}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 text-teal-300">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Max Vault Bad Debt: $0.000000
              </span>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                GitHub <ExternalLink className="h-2.5 w-2.5" />
              </a>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-1.5">
            <span className="text-slate-400">Verified Devnet TXs:</span>
            {VERIFIED_DEVNET_PROOFS.map((p) => (
              <a
                key={p.tx}
                href={solanaExplorerTxUrl(p.tx)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded border border-slate-800 bg-[#080d16] px-2 py-0.5 text-slate-200 hover:border-teal-500/40 hover:text-teal-200"
              >
                <span>{p.label}</span>
                <span className="text-slate-400">({p.detail})</span>
                <ExternalLink className="h-2.5 w-2.5 text-teal-400" />
              </a>
            ))}
          </div>
        </footer>
      </div>
    </div>
  );
}
