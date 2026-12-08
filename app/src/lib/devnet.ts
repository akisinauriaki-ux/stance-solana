import {
  PM_AMM_REGISTRY_PDA,
  PYTH_BTC_USD_DEVNET,
  PYTH_SOL_USD_DEVNET,
  SOLANA_DEVNET_RPC,
  STANCE_PROGRAM_ID,
  VAULT_SEEDS,
} from "../constants";
import type { DevnetSnapshot, LiveVaultOnChain } from "../types";
import { parseUsdInputToE6 } from "./math";

interface RpcResponse<T> {
  result?: T;
  error?: { message?: string };
}

interface MultiAccountValue {
  data?: [string, string];
  owner?: string;
}

const PHASES: readonly LiveVaultOnChain["phase"][] = [
  "Open",
  "ActivatedYes",
  "ActivatedNo",
  "Settled",
  "ExpiredRefund",
];

function combineSignal(outer?: AbortSignal, timeoutMs = 8000): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) {
      ctrl.abort();
    } else {
      outer.addEventListener("abort", onOuterAbort, { once: true });
    }
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (outer) outer.removeEventListener("abort", onOuterAbort);
    },
  };
}

export function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function decodePythPriceE6(bytes: Uint8Array): bigint | null {
  if (bytes.length < 133 || bytes[40] !== 1) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawPrice = view.getBigInt64(73, true);
  if (rawPrice <= 0n) return null;
  const expo = view.getInt32(89, true);
  if (expo < -18 || expo > 0) return null;
  if (expo === -6) return rawPrice;
  if (expo < -6) return rawPrice / 10n ** BigInt(-6 - expo);
  return rawPrice * 10n ** BigInt(expo + 6);
}

export function decodeStanceMarket(address: string, bytes: Uint8Array): LiveVaultOnChain | null {
  if (bytes.length < 516) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const phaseIdx = bytes[288] ?? 0;
  const phase = PHASES[phaseIdx] ?? "Open";
  const yesStrikesE6: [bigint, bigint, bigint] = [
    view.getBigUint64(240, true),
    view.getBigUint64(248, true),
    view.getBigUint64(256, true),
  ];
  const noStrikesE6: [bigint, bigint, bigint] = [
    view.getBigUint64(264, true),
    view.getBigUint64(272, true),
    view.getBigUint64(280, true),
  ];
  return {
    stanceMarket: address,
    phase,
    totalDepositedE6: view.getBigUint64(498, true),
    totalClaimedE6: view.getBigUint64(506, true),
    yesStrikesE6,
    noStrikesE6,
  };
}

async function rpcCall<T>(
  method: string,
  params: unknown[],
  outerSignal?: AbortSignal,
  timeoutMs = 8000,
): Promise<T> {
  const { signal, cleanup } = combineSignal(outerSignal, timeoutMs);
  try {
    const res = await fetch(SOLANA_DEVNET_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal,
    });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const json = (await res.json()) as RpcResponse<T>;
    if (json.error) throw new Error(json.error.message || "RPC error");
    if (json.result === undefined) throw new Error("Empty RPC result");
    return json.result;
  } finally {
    cleanup();
  }
}

async function fetchCoinbaseFallback(
  pair: "SOL-USD" | "BTC-USD",
  outerSignal?: AbortSignal,
): Promise<bigint | null> {
  const { signal, cleanup } = combineSignal(outerSignal, 4500);
  try {
    const res = await fetch(`https://api.coinbase.com/v2/prices/${pair}/spot`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: { amount?: string } };
    const amt = data.data?.amount;
    if (!amt) return null;
    const parsed = parseUsdInputToE6(amt);
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

async function fetchFromGoApi(outerSignal?: AbortSignal): Promise<DevnetSnapshot | null> {
  const apiBase = (import.meta.env.VITE_STANCE_API_URL as string | undefined)?.trim();
  if (!apiBase) return null;
  const { signal, cleanup } = combineSignal(outerSignal, 4500);
  try {
    const res = await fetch(`${apiBase.replace(/\/$/, "")}/api/v1/snapshot`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      slot?: number;
      solUsdE6?: number;
      btcUsdE6?: number;
      stale?: boolean;
    };
    if (!data.slot) return null;
    return {
      ok: true,
      source: "GO_API",
      slot: data.slot,
      pmAmmMarketCount: null,
      stanceDeployed: true,
      solUsdE6: data.solUsdE6 ? BigInt(data.solUsdE6) : null,
      btcUsdE6: data.btcUsdE6 ? BigInt(data.btcUsdE6) : null,
      vaultsByAddress: {},
      fetchedAtMs: Date.now(),
      note: data.stale ? "Go API cached Devnet snapshot" : "Live Go API Devnet feed synced",
    };
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

// Lightweight Devnet sync: uses 1x getSlot + 1x getMultipleAccounts (zero getProgramAccounts storms!).
export async function fetchDevnetSnapshot(outerSignal?: AbortSignal): Promise<DevnetSnapshot> {
  const apiSnap = await fetchFromGoApi(outerSignal);
  if (apiSnap) return apiSnap;

  const vaultKeys = VAULT_SEEDS.map((v) => v.stanceMarket);
  const accountBatch = [
    STANCE_PROGRAM_ID,
    PM_AMM_REGISTRY_PDA,
    PYTH_SOL_USD_DEVNET,
    PYTH_BTC_USD_DEVNET,
    ...vaultKeys,
  ];

  const [slotRes, multiRes] = await Promise.allSettled([
    rpcCall<number>("getSlot", [{ commitment: "confirmed" }], outerSignal, 8000),
    rpcCall<{ value: Array<MultiAccountValue | null> }>(
      "getMultipleAccounts",
      [accountBatch, { encoding: "base64", commitment: "confirmed" }],
      outerSignal,
      9000,
    ),
  ]);

  const slot = slotRes.status === "fulfilled" ? slotRes.value : null;
  const values = multiRes.status === "fulfilled" ? multiRes.value.value : [];

  const stanceDeployed = Boolean(values[0]);

  let pmAmmMarketCount: number | null = null;
  const regData = values[1]?.data?.[0];
  if (regData) {
    const b = decodeBase64ToBytes(regData);
    if (b.length >= 48) {
      const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
      pmAmmMarketCount = Number(view.getBigUint64(40, true));
    }
  }

  let solUsdE6: bigint | null = null;
  const solPythData = values[2]?.data?.[0];
  if (solPythData) {
    solUsdE6 = decodePythPriceE6(decodeBase64ToBytes(solPythData));
  }

  let btcUsdE6: bigint | null = null;
  const btcPythData = values[3]?.data?.[0];
  if (btcPythData) {
    btcUsdE6 = decodePythPriceE6(decodeBase64ToBytes(btcPythData));
  }

  const vaultsByAddress: Record<string, LiveVaultOnChain> = {};
  vaultKeys.forEach((addr, idx) => {
    const rawB64 = values[4 + idx]?.data?.[0];
    if (!rawB64) return;
    const decoded = decodeStanceMarket(addr, decodeBase64ToBytes(rawB64));
    if (decoded) vaultsByAddress[addr] = decoded;
  });

  // Fallback to Coinbase spot only if Pyth Devnet accounts were unavailable.
  if (solUsdE6 === null || btcUsdE6 === null) {
    const [fbSol, fbBtc] = await Promise.all([
      solUsdE6 === null ? fetchCoinbaseFallback("SOL-USD", outerSignal) : Promise.resolve(solUsdE6),
      btcUsdE6 === null ? fetchCoinbaseFallback("BTC-USD", outerSignal) : Promise.resolve(btcUsdE6),
    ]);
    solUsdE6 = fbSol;
    btcUsdE6 = fbBtc;
  }

  const ok = slot !== null;
  return {
    ok,
    source: ok ? "DEVNET_RPC" : "OFFLINE_FALLBACK",
    slot,
    pmAmmMarketCount,
    stanceDeployed: ok ? stanceDeployed : true,
    solUsdE6,
    btcUsdE6,
    vaultsByAddress,
    fetchedAtMs: Date.now(),
    note: ok
      ? "Live Devnet RPC + Pyth PriceUpdateV2 synced"
      : "Standalone Demo mode (Devnet RPC unreachable)",
  };
}

export interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58: () => string };
  connect: () => Promise<{ publicKey: { toBase58: () => string } }>;
  disconnect?: () => Promise<void>;
  signAndSendTransaction?: (
    tx: unknown,
    opts?: { skipPreflight?: boolean; preflightCommitment?: string },
  ) => Promise<{ signature: string } | string>;
}

declare global {
  interface Window {
    solana?: InjectedSolanaProvider;
    solflare?: InjectedSolanaProvider;
  }
}

export function getSolanaProvider(): InjectedSolanaProvider | null {
  if (typeof window === "undefined") return null;
  if (window.solana?.connect) return window.solana;
  if (window.solflare?.connect) return window.solflare;
  return null;
}

export function formatSolanaWalletError(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as { code?: unknown; message?: unknown };
    if (rec.code === 4001) return "Wallet request cancelled in extension.";
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message.slice(0, 160);
    }
  }
  return "No Solana wallet detected — use Interactive Demo Mode or install Phantom / Solflare.";
}
