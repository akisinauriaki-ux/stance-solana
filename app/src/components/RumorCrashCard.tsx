import { useState } from "react";
import { AlertOctagon, Play, RotateCcw, ShieldCheck } from "lucide-react";
import { DEFAULT_MMR_BPS } from "../constants";
import {
  formatBpsPct,
  formatSignedUsdE6,
  formatUsdE6,
  simulatePreNewsRumorCrash,
} from "../lib/math";

interface RumorCrashCardProps {
  depositE6: bigint;
  leverageBps: bigint;
}

const WICK_PRESETS_BPS = [
  { bps: 1200n, label: "-12% Rumor" },
  { bps: 1600n, label: "-16% Liq Wick" },
  { bps: 2200n, label: "-22% Flash Crash" },
] as const;

export function RumorCrashCard({ depositE6, leverageBps }: RumorCrashCardProps) {
  const [wickBps, setWickBps] = useState<bigint>(1600n);
  const [triggered, setTriggered] = useState(false);

  const safeDeposit = depositE6 > 0n ? depositE6 : 300_000_000n;
  const cmp = simulatePreNewsRumorCrash(safeDeposit, leverageBps, DEFAULT_MMR_BPS, wickBps);
  const levLabel = `${Number(leverageBps) / 10_000}×`;

  const perpBarWidth = triggered
    ? Math.max(0, Math.min(100, Number((cmp.standardPerpEquityE6 * 100n) / safeDeposit)))
    : 100;

  return (
    <section className="stance-card rounded-xl p-3.5" aria-label="Pre-news rumor crash test">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Pre-News Rumor Crash-Test (Before pm-AMM Resolves)
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Honest isolated-margin math:{" "}
            <code className="text-slate-300">
              liq_drop = 1/{levLabel} − 4% MMR = −{formatBpsPct(cmp.liquidationDropBps, 0)}
            </code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {WICK_PRESETS_BPS.map((p) => (
            <button
              key={p.bps.toString()}
              type="button"
              aria-pressed={wickBps === p.bps}
              onClick={() => {
                setWickBps(p.bps);
                setTriggered(true);
              }}
              className={`rounded-md border px-2 py-1 font-mono text-[10px] transition-colors cursor-pointer ${
                wickBps === p.bps && triggered
                  ? "border-red-500/60 bg-red-500/15 text-red-200"
                  : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:text-white"
              }`}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setTriggered((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-slate-100 hover:bg-slate-700 cursor-pointer"
          >
            {triggered ? (
              <>
                <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reset
              </>
            ) : (
              <>
                <Play className="h-3 w-3" aria-hidden="true" /> Run Shock
              </>
            )}
          </button>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {/* Rival Standard Isolated Perp — Crimson reserved strictly for liquidation */}
        <div
          className={`rounded-lg border p-3 transition-colors ${
            triggered && cmp.standardPerpLiquidated
              ? "border-red-500/60 bg-red-950/25"
              : triggered
                ? "border-amber-500/50 bg-amber-950/20"
                : "border-slate-800 bg-[#0b111b]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-200">
              Standard {levLabel} Isolated Perp
            </span>
            {triggered ? (
              cmp.standardPerpLiquidated ? (
                <span className="inline-flex items-center gap-1 rounded bg-red-600/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-300">
                  <AlertOctagon className="h-3 w-3" aria-hidden="true" /> LIQUIDATED
                </span>
              ) : (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                  SEVERE DRAWDOWN
                </span>
              )
            ) : (
              <span className="font-mono text-[10px] text-slate-400">LIVE RISK</span>
            )}
          </div>

          <div className="mt-1.5 flex items-baseline justify-between font-mono tabular-nums">
            <span
              className={`text-base font-bold ${
                triggered && cmp.standardPerpLiquidated
                  ? "text-red-400"
                  : triggered
                    ? "text-amber-300"
                    : "text-slate-100"
              }`}
            >
              {triggered ? formatUsdE6(cmp.standardPerpEquityE6) : formatUsdE6(safeDeposit)}
            </span>
            <span className="text-[11px] text-slate-400">
              {triggered ? formatSignedUsdE6(-cmp.standardPerpLossE6) : "$0.00"}
            </span>
          </div>

          <svg
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className="mt-2 block h-1.5 w-full overflow-hidden rounded-full"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="6" className="fill-slate-800" />
            <rect
              x="0"
              y="0"
              width={perpBarWidth}
              height="6"
              className={
                triggered && cmp.standardPerpLiquidated
                  ? "fill-red-500"
                  : triggered
                    ? "fill-amber-400"
                    : "fill-slate-500"
              }
            />
          </svg>
        </div>

        {/* Stance Dormant Contingent Perp */}
        <div className="rounded-lg border border-teal-500/40 bg-teal-950/15 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-teal-100">
              Stance {levLabel} (Pre-Resolution)
            </span>
            <span className="inline-flex items-center gap-1 rounded bg-teal-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-teal-300">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" /> ARMED &amp; SAFE
            </span>
          </div>

          <div className="mt-1.5 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-base font-bold text-white">{formatUsdE6(safeDeposit)}</span>
            <span className="text-[11px] text-teal-300">$0.00 (0% drawdown)</span>
          </div>

          <svg
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className="mt-2 block h-1.5 w-full overflow-hidden rounded-full"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="6" className="fill-slate-800" />
            <rect x="0" y="0" width="100" height="6" className="fill-teal-400" />
          </svg>
        </div>
      </div>
    </section>
  );
}
