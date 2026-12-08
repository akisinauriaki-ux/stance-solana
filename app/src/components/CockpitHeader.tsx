import { Clock, ExternalLink, RefreshCw, Wallet, X } from "lucide-react";
import {
  VAULT_SEEDS,
  shortenKey,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
} from "../constants";
import { formatProbPct, formatUsdE6 } from "../lib/math";
import type { AppMode, ArmedTicket, DevnetSnapshot, VaultSeed } from "../types";
import { LiveCountdown } from "./LiveCountdown";

interface CockpitHeaderProps {
  activeVault: VaultSeed;
  onSelectVault: (id: string) => void;
  probByVault: Record<string, bigint>;
  tickets: ArmedTicket[];
  appMode: AppMode;
  onChangeAppMode: (mode: AppMode) => void;
  syncing: boolean;
  onSyncDevnet: () => void;
  walletKey: string | null;
  walletBusy: boolean;
  onConnectWallet: () => void;
  devnet: DevnetSnapshot | null;
  freeUsdcE6: bigint;
  totalLockedE6: bigint;
  spotE6: bigint;
  priceDecimals: number;
  mountUnixSec: number;
  notice: string | null;
  lastTxSig: string | null;
  onDismissNotice: () => void;
}

export function CockpitHeader({
  activeVault,
  onSelectVault,
  probByVault,
  tickets,
  appMode,
  onChangeAppMode,
  syncing,
  onSyncDevnet,
  walletKey,
  walletBusy,
  onConnectWallet,
  devnet,
  freeUsdcE6,
  totalLockedE6,
  spotE6,
  priceDecimals,
  mountUnixSec,
  notice,
  lastTxSig,
  onDismissNotice,
}: CockpitHeaderProps) {
  return (
    <>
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
                  onClick={() => onSelectVault(v.id)}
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
              onClick={() => onChangeAppMode("DEMO")}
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
              onClick={() => onChangeAppMode("DEVNET")}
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
            onClick={onSyncDevnet}
            disabled={syncing}
            aria-label="Refresh Solana Devnet telemetry"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={onConnectWallet}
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
            onClick={onDismissNotice}
            aria-label="Dismiss notice"
            className="text-amber-300 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
