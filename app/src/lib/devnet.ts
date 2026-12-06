import { PM_AMM_PROGRAM_ID, SOLANA_DEVNET_RPC, STANCE_PROGRAM_ID } from "../constants";
import type { DevnetSnapshot } from "../types";
import { parseUsdInputToE6 } from "./math";

interface RpcResponse<T> {
  result?: T;
  error?: { message?: string };
}

async function rpcCall<T>(method: string, params: unknown[], timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(SOLANA_DEVNET_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const json = (await res.json()) as RpcResponse<T>;
    if (json.error) throw new Error(json.error.message || "RPC error");
    if (json.result === undefined) throw new Error("Empty RPC result");
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSpotUsdE6(pair: "SOL-USD" | "BTC-USD"): Promise<bigint | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`https://api.coinbase.com/v2/prices/${pair}/spot`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: { amount?: string } };
    const amt = data.data?.amount;
    if (!amt) return null;
    const parsed = parseUsdInputToE6(amt);
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDevnetSnapshot(): Promise<DevnetSnapshot> {
  const [slotRes, acctRes, pmRes, solRes, btcRes] = await Promise.allSettled([
    rpcCall<number>("getSlot", []),
    rpcCall<{ value: unknown | null }>("getAccountInfo", [
      STANCE_PROGRAM_ID,
      { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
    ]),
    rpcCall<Array<{ pubkey: string }>>("getProgramAccounts", [
      PM_AMM_PROGRAM_ID,
      { dataSlice: { offset: 0, length: 0 } },
    ], 11000),
    fetchSpotUsdE6("SOL-USD"),
    fetchSpotUsdE6("BTC-USD"),
  ]);

  const slot = slotRes.status === "fulfilled" ? slotRes.value : null;
  const stanceDeployed = acctRes.status === "fulfilled" && acctRes.value.value !== null;
  const pmAmmAccountCount = pmRes.status === "fulfilled" ? pmRes.value.length : null;
  const solUsdE6 = solRes.status === "fulfilled" ? solRes.value : null;
  const btcUsdE6 = btcRes.status === "fulfilled" ? btcRes.value : null;

  const ok = slot !== null;
  const note = ok
    ? stanceDeployed
      ? "Live Devnet RPC synced"
      : "Devnet RPC live · Stance binary compiled (awaiting Devnet deploy)"
    : "Standalone Demo mode (Devnet RPC unreachable)";

  return {
    ok,
    slot,
    pmAmmAccountCount,
    stanceDeployed,
    solUsdE6,
    btcUsdE6,
    fetchedAtMs: Date.now(),
    note,
  };
}

export interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58: () => string };
  connect: () => Promise<{ publicKey: { toBase58: () => string } }>;
  disconnect?: () => Promise<void>;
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
    if (rec.code === 4001) return "Wallet connection cancelled in extension.";
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message.slice(0, 140);
    }
  }
  return "No Solana wallet detected — use Interactive Demo Mode or install Phantom / Solflare.";
}
