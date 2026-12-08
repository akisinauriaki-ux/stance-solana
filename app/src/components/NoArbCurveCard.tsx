import { useMemo } from "react";
import { computeThreeTierStrikes, formatProbPct, formatUsdE6 } from "../lib/math";
import type { TierIndex } from "../types";

interface NoArbCurveCardProps {
  assetSymbol: string;
  spotE6: bigint;
  probYesE6: bigint;
  selectedTier: TierIndex;
  onChangeProbYesE6: (next: bigint) => void;
}

const CHART_W = 560;
const CHART_H = 148;
const PAD_L = 56;
const PAD_R = 46;
const PAD_T = 16;
const PAD_B = 26;

export function NoArbCurveCard({
  assetSymbol,
  spotE6,
  probYesE6,
  selectedTier,
  onChangeProbYesE6,
}: NoArbCurveCardProps) {
  const activeQuote = useMemo(
    () => computeThreeTierStrikes(spotE6, probYesE6)[selectedTier],
    [spotE6, probYesE6, selectedTier],
  );

  const spotNum = Number(spotE6) / 1e6;
  const deltaNum = Number(activeQuote.deltaE6) / 1e6;
  const minY = spotNum * (1 - deltaNum * 1.05);
  const maxY = spotNum * (1 + deltaNum * 1.05);
  const spanY = Math.max(0.01, maxY - minY);

  const mapX = (pPct: number) => PAD_L + ((pPct - 5) / 90) * (CHART_W - PAD_L - PAD_R);
  const mapY = (price: number) => PAD_T + ((maxY - price) / spanY) * (CHART_H - PAD_T - PAD_B);

  const { yesPath, noPath } = useMemo(() => {
    const xAt = (pPct: number) => PAD_L + ((pPct - 5) / 90) * (CHART_W - PAD_L - PAD_R);
    const yAt = (price: number) => PAD_T + ((maxY - price) / spanY) * (CHART_H - PAD_T - PAD_B);
    const yesPts: string[] = [];
    const noPts: string[] = [];
    for (let p = 5; p <= 95; p += 5) {
      const fYes = spotNum * (1 + (1 - p / 100) * deltaNum);
      const fNo = spotNum * (1 - (p / 100) * deltaNum);
      const cmd = p === 5 ? "M" : "L";
      yesPts.push(`${cmd}${xAt(p).toFixed(1)},${yAt(fYes).toFixed(1)}`);
      noPts.push(`${cmd}${xAt(p).toFixed(1)},${yAt(fNo).toFixed(1)}`);
    }
    return { yesPath: yesPts.join(" "), noPath: noPts.join(" ") };
  }, [spotNum, deltaNum, maxY, spanY]);

  const pPct = Number(probYesE6) / 10_000;
  const curX = mapX(pPct);
  const curYesY = mapY(Number(activeQuote.yesStrikeE6) / 1e6);
  const curNoY = mapY(Number(activeQuote.noStrikeE6) / 1e6);
  const spotY = mapY(spotNum);

  const decimals = spotE6 >= 10_000_000_000n ? 0 : 2;
  const driftE6 =
    activeQuote.noArbCheckE6 >= spotE6
      ? activeQuote.noArbCheckE6 - spotE6
      : spotE6 - activeQuote.noArbCheckE6;

  return (
    <section className="stance-card rounded-xl p-3.5" aria-label="No-arbitrage forward strike curve">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            No-Arbitrage Conditional Forward Curve · {activeQuote.name} Tier
          </h2>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
            p·F_YES + (1−p)·F_NO ={" "}
            <span className="text-slate-100">{formatUsdE6(activeQuote.noArbCheckE6, decimals)}</span>{" "}
            (spot {formatUsdE6(spotE6, decimals)} · err {driftE6.toString()} μUSDC ✓)
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="inline-flex items-center gap-1 rounded border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-teal-300">
            F_YES {formatUsdE6(activeQuote.yesStrikeE6, decimals)}
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-blue-300">
            F_NO {formatUsdE6(activeQuote.noStrikeE6, decimals)}
          </span>
        </div>
      </div>

      <div className="mt-2 overflow-hidden rounded-lg border border-slate-800 bg-[#080d16] p-1">
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          className="block h-32 w-full"
          role="img"
          aria-label={`Conditional ${assetSymbol} strike lines from 5% to 95% probability`}
        >
          {/* Spot baseline */}
          <line
            x1={PAD_L}
            y1={spotY}
            x2={CHART_W - PAD_R}
            y2={spotY}
            stroke="#475569"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <text
            x={PAD_L - 6}
            y={spotY + 3}
            textAnchor="end"
            className="fill-slate-400 font-mono text-[9px]"
          >
            S₀ {formatUsdE6(spotE6, 0)}
          </text>

          {/* Max / Min axis ticks */}
          <text
            x={PAD_L - 6}
            y={PAD_T + 5}
            textAnchor="end"
            className="fill-slate-400 font-mono text-[9px]"
          >
            {formatUsdE6(BigInt(Math.round(maxY * 1e6)), 0)}
          </text>
          <text
            x={PAD_L - 6}
            y={CHART_H - PAD_B}
            textAnchor="end"
            className="fill-slate-400 font-mono text-[9px]"
          >
            {formatUsdE6(BigInt(Math.round(minY * 1e6)), 0)}
          </text>

          {/* F_YES (solid) & F_NO (dashed) exact no-arb curves with direct non-color end labels */}
          <path d={yesPath} fill="none" stroke="#14b8a6" strokeWidth="2.4" />
          <path
            d={noPath}
            fill="none"
            stroke="#3b82f6"
            strokeWidth="2.4"
            strokeDasharray="6 3"
          />
          <text
            x={mapX(95) + 5}
            y={mapY(spotNum * (1 + 0.05 * deltaNum)) + 3}
            className="fill-teal-300 font-mono text-[9px] font-bold"
          >
            F_YES
          </text>
          <text
            x={mapX(95) + 5}
            y={mapY(spotNum * (1 - 0.95 * deltaNum)) + 3}
            className="fill-blue-300 font-mono text-[9px] font-bold"
          >
            F_NO
          </text>

          {/* Current pm-AMM probability vertical crosshair */}
          <line
            x1={curX}
            y1={PAD_T}
            x2={curX}
            y2={CHART_H - PAD_B}
            stroke="#94a3b8"
            strokeWidth="1"
            strokeDasharray="2 3"
          />
          <circle cx={curX} cy={curYesY} r="4.5" fill="#5eead4" stroke="#0b111b" strokeWidth="1.5" />
          <circle cx={curX} cy={curNoY} r="4.5" fill="#93c5fd" stroke="#0b111b" strokeWidth="1.5" />

          {/* X-axis probability labels */}
          {[10, 30, 50, 70, 90].map((tick) => (
            <text
              key={tick}
              x={mapX(tick)}
              y={CHART_H - 8}
              textAnchor="middle"
              className="fill-slate-400 font-mono text-[9px]"
            >
              {tick}%
            </text>
          ))}
        </svg>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <label
          htmlFor="pmamm-prob-slider"
          className="font-mono text-[11px] text-slate-300 tabular-nums"
        >
          pm-AMM p(YES): <strong className="text-teal-300">{formatProbPct(probYesE6, 0)}</strong>
        </label>
        <input
          id="pmamm-prob-slider"
          type="range"
          min={10}
          max={90}
          step={1}
          value={Math.round(pPct)}
          onChange={(e) => onChangeProbYesE6(BigInt(Number(e.target.value)) * 10_000n)}
          className="h-1.5 flex-1 cursor-pointer accent-teal-400"
        />
        <span className="font-mono text-[10px] text-slate-400">
          Drag to simulate Gaussian pm-AMM shift
        </span>
      </div>
    </section>
  );
}
