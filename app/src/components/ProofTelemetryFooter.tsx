import { CheckCircle2, ExternalLink } from "lucide-react";
import {
  GITHUB_REPO_URL,
  PM_AMM_PROGRAM_ID,
  STANCE_PROGRAM_ID,
  VERIFIED_DEVNET_PROOFS,
  shortenKey,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
} from "../constants";
import type { DevnetSnapshot } from "../types";

interface ProofTelemetryFooterProps {
  devnet: DevnetSnapshot | null;
}

export function ProofTelemetryFooter({ devnet }: ProofTelemetryFooterProps) {
  return (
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
  );
}
