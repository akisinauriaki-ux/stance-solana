import { ArmedTicketsCard } from "./components/ArmedTicketsCard";
import { CockpitHeader } from "./components/CockpitHeader";
import { NoArbCurveCard } from "./components/NoArbCurveCard";
import { ProofTelemetryFooter } from "./components/ProofTelemetryFooter";
import { RumorCrashCard } from "./components/RumorCrashCard";
import { StanceBuilderCard } from "./components/StanceBuilderCard";
import { useStanceCockpit } from "./hooks/useStanceCockpit";

export function App() {
  const c = useStanceCockpit();

  return (
    <div className="bg-stance-grid min-h-dvh w-full px-3 py-2 sm:px-5 sm:py-2.5">
      <div className="mx-auto flex max-w-7xl flex-col gap-2">
        <CockpitHeader
          activeVault={c.activeVault}
          onSelectVault={c.setActiveVaultId}
          probByVault={c.probByVault}
          tickets={c.tickets}
          appMode={c.appMode}
          onChangeAppMode={c.setAppMode}
          syncing={c.syncing}
          onSyncDevnet={() => void c.syncDevnet()}
          walletKey={c.walletKey}
          walletBusy={c.walletBusy}
          onConnectWallet={() => void c.handleConnectWallet()}
          devnet={c.devnet}
          freeUsdcE6={c.freeUsdcE6}
          totalLockedE6={c.totalLockedE6}
          spotE6={c.spotE6}
          priceDecimals={c.priceDecimals}
          mountUnixSec={c.mountUnixSec}
          notice={c.notice}
          lastTxSig={c.lastTxSig}
          onDismissNotice={c.dismissNotice}
        />

        {/* Main 2-Column Cockpit: Zone 1 (Left 42%) + Zone 2 (Right 58%) */}
        <main className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          <StanceBuilderCard
            appMode={c.appMode}
            vaultPhase={c.vaultPhase}
            stanceMode={c.stanceMode}
            onChangeStanceMode={c.setStanceMode}
            depositInput={c.depositInput}
            onChangeDepositInput={c.setDepositInput}
            depositE6={c.depositE6}
            depositValid={c.depositValid}
            freeUsdcE6={c.freeUsdcE6}
            leverageBps={c.leverageBps}
            onChangeLeverageBps={c.setLeverageBps}
            tier={c.tier}
            onChangeTier={c.setTier}
            quotes={c.quotes}
            priceDecimals={c.priceDecimals}
            tilt={c.tilt}
            preview={c.preview}
            txBusy={c.txBusy}
            onArmStance={() => void c.handleArmStance()}
          />

          {/* ZONE 2: LIVE MARKET & PROOF */}
          <div className="flex flex-col gap-2.5 lg:col-span-7">
            <NoArbCurveCard
              assetSymbol={c.activeVault.assetPair.replace("-USD", "")}
              spotE6={c.spotE6}
              probYesE6={c.probYesE6}
              selectedTier={c.tier}
              onChangeProbYesE6={c.setActiveProbYesE6}
            />

            <RumorCrashCard depositE6={c.depositE6} leverageBps={c.leverageBps} />

            <ArmedTicketsCard
              activeVault={c.activeVault}
              vaultPhase={c.vaultPhase}
              phaseByVault={c.phaseByVault}
              settlePctByVault={c.settlePctByVault}
              settleMovePct={c.settleMovePct}
              onChangeSettleMovePct={c.setActiveSettleMovePct}
              settlementPriceE6={c.settlementPriceE6}
              priceDecimals={c.priceDecimals}
              tickets={c.tickets}
              poolsByVault={c.poolsByVault}
              liveSpotE6={c.liveSpotE6}
              onResolveVault={c.handleResolveVault}
              onResetDemo={c.handleResetDemo}
              onDisarm={c.handleDisarm}
            />
          </div>
        </main>

        <ProofTelemetryFooter devnet={c.devnet} />
      </div>
    </div>
  );
}
