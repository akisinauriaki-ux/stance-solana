import { Shield, Swords, Zap } from "lucide-react";
import { LEVERAGE_OPTIONS_BPS } from "../constants";
import type { StancePreview } from "../hooks/useStanceCockpit";
import {
  formatBpsPct,
  formatExactUsdInput,
  formatSignedUsdE6,
  formatUsdE6,
} from "../lib/math";
import type { AppMode, CrowdTilt, StanceMode, TierIndex, TierQuote, VaultPhase } from "../types";

interface StanceBuilderCardProps {
  appMode: AppMode;
  vaultPhase: VaultPhase;
  stanceMode: StanceMode;
  onChangeStanceMode: (mode: StanceMode) => void;
  depositInput: string;
  onChangeDepositInput: (val: string) => void;
  depositE6: bigint;
  depositValid: boolean;
  freeUsdcE6: bigint;
  leverageBps: bigint;
  onChangeLeverageBps: (bps: bigint) => void;
  tier: TierIndex;
  onChangeTier: (tier: TierIndex) => void;
  quotes: [TierQuote, TierQuote, TierQuote];
  priceDecimals: number;
  tilt: CrowdTilt;
  preview: StancePreview;
  txBusy: boolean;
  onArmStance: () => void;
}

export function StanceBuilderCard({
  appMode,
  vaultPhase,
  stanceMode,
  onChangeStanceMode,
  depositInput,
  onChangeDepositInput,
  depositE6,
  depositValid,
  freeUsdcE6,
  leverageBps,
  onChangeLeverageBps,
  tier,
  onChangeTier,
  quotes,
  priceDecimals,
  tilt,
  preview,
  txBusy,
  onArmStance,
}: StanceBuilderCardProps) {
  const levLabel = `${Number(leverageBps) / 10_000}×`;
  const matchBarWidth = Math.max(4, Math.min(100, Number(tilt.primaryFillBps / 100n)));

  return (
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
            onClick={() => onChangeStanceMode("OFFENSE")}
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
            onClick={() => onChangeStanceMode("DEFENSE")}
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
            onClick={() => onChangeStanceMode("DUAL")}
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
                    onChangeDepositInput(formatExactUsdInput(v));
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
              onChange={(e) => onChangeDepositInput(e.target.value)}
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
                onClick={() => onChangeLeverageBps(opt)}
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
                  onClick={() => onChangeTier(q.tier)}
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
              {tilt.tiltBonusBps > 0n ? ` · +${formatBpsPct(tilt.tiltBonusBps, 1)} tilt` : ""}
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
        onClick={onArmStance}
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
  );
}
