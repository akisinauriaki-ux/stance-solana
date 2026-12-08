import { ExternalLink, RotateCcw, Trash2 } from "lucide-react";
import { TIER_NAMES, VAULT_SEEDS, solanaExplorerTxUrl } from "../constants";
import type { VaultRiskPools } from "../hooks/useStanceCockpit";
import { computeTicketPayout, formatSignedUsdE6, formatUsdE6 } from "../lib/math";
import type { ArmedTicket, VaultPhase, VaultSeed } from "../types";

interface ArmedTicketsCardProps {
  activeVault: VaultSeed;
  vaultPhase: VaultPhase;
  phaseByVault: Record<string, VaultPhase>;
  settlePctByVault: Record<string, number>;
  settleMovePct: number;
  onChangeSettleMovePct: (pct: number) => void;
  settlementPriceE6: bigint;
  priceDecimals: number;
  tickets: ArmedTicket[];
  poolsByVault: Record<string, VaultRiskPools>;
  liveSpotE6: (pair: "SOL-USD" | "BTC-USD", fallback: bigint) => bigint;
  onResolveVault: (outcome: "RESOLVED_YES" | "RESOLVED_NO") => void;
  onResetDemo: () => void;
  onDisarm: (id: string) => void;
}

export function ArmedTicketsCard({
  activeVault,
  vaultPhase,
  phaseByVault,
  settlePctByVault,
  settleMovePct,
  onChangeSettleMovePct,
  settlementPriceE6,
  priceDecimals,
  tickets,
  poolsByVault,
  liveSpotE6,
  onResolveVault,
  onResetDemo,
  onDisarm,
}: ArmedTicketsCardProps) {
  return (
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
            onClick={() => onResolveVault("RESOLVED_YES")}
            className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-[10px] font-semibold text-teal-200 hover:bg-teal-500/20 cursor-pointer"
          >
            Resolve YES
          </button>
          <button
            type="button"
            onClick={() => onResolveVault("RESOLVED_NO")}
            className="rounded-md border border-blue-500/40 bg-blue-500/10 px-2 py-1 text-[10px] font-semibold text-blue-200 hover:bg-blue-500/20 cursor-pointer"
          >
            Resolve NO
          </button>
          <button
            type="button"
            onClick={onResetDemo}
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
            onChange={(e) => onChangeSettleMovePct(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-teal-400"
          />
        </div>
      )}

      {tickets.length === 0 ? (
        <div className="mt-2 rounded-lg border border-dashed border-slate-800 bg-[#080d16] px-4 py-3.5 text-center text-xs text-slate-400">
          No tickets armed yet. Click <strong className="text-teal-300">Arm Dual Stance</strong> on
          the left to lock your first multi-vault ticket (e.g. $300 on FOMC Hold, $200 on US CPI).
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
                    isLongOnWinningBranch: ph === "RESOLVED_YES" ? tk.yesIsLong : !tk.noIsShort,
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
                        (
                        {payout.isDeadRefund
                          ? "100% dead-branch refund"
                          : formatSignedUsdE6(payout.payoutE6 - tk.depositE6)}
                        )
                      </span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onDisarm(tk.id)}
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
  );
}
