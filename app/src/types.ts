export type StanceMode = "OFFENSE" | "DEFENSE" | "DUAL";
export type TierIndex = 0 | 1 | 2;
export type AppMode = "DEMO" | "DEVNET";
export type VaultPhase = "OPEN" | "RESOLVED_YES" | "RESOLVED_NO";

export interface VaultSeed {
  id: string;
  symbol: string;
  title: string;
  question: string;
  assetPair: "SOL-USD" | "BTC-USD";
  defaultSpotE6: bigint;
  defaultProbYesE6: bigint; // 50_000..950_000 (1_000_000 = 100%)
  gicotOffsetSec: number;
  // Verified live Solana Devnet bindings
  pmAmmMarket: string;
  pmAmmPool: string;
  stanceMarket: string;
  stanceVault: string;
  devnetWritable: boolean;
  // Seeded counterparty risk pools (5x-normalized micro-USDC per tier) for live crowd-tilt & solvency preview
  baseYesLongRiskE6: [bigint, bigint, bigint];
  baseYesShortRiskE6: [bigint, bigint, bigint];
  baseNoLongRiskE6: [bigint, bigint, bigint];
  baseNoShortRiskE6: [bigint, bigint, bigint];
}

export interface TierQuote {
  tier: TierIndex;
  name: "Safe" | "Fair" | "Aggressive";
  deltaE6: bigint;
  yesStrikeE6: bigint;
  noStrikeE6: bigint;
  noArbCheckE6: bigint;
}

export interface CrowdTilt {
  primaryPoolE6: bigint;
  counterpartyPoolE6: bigint;
  matchedE6: bigint;
  primaryFillBps: bigint;
  counterFillBps: bigint;
  scarceSide: "BALANCED" | "PRIMARY" | "COUNTERPARTY";
  tiltBonusBps: bigint;
}

export interface RumorCrashComparison {
  depositE6: bigint;
  leverageBps: bigint;
  mmrBps: bigint;
  rumorDropBps: bigint;
  liquidationDropBps: bigint;
  standardPerpEquityE6: bigint;
  standardPerpLossE6: bigint;
  standardPerpLiquidated: boolean;
  stanceEquityE6: bigint;
  stanceLossE6: bigint;
  stanceLiquidated: boolean;
}

export interface ArmedTicket {
  id: string;
  positionId: number;
  vaultId: string;
  mode: StanceMode;
  tier: TierIndex;
  leverageBps: bigint; // 20_000 = 2x, 30_000 = 3x, 50_000 = 5x
  depositE6: bigint;
  yesArmed: boolean;
  yesIsLong: boolean;
  noArmed: boolean;
  noIsShort: boolean;
  armedAtMs: number;
  yesStrikeE6: bigint;
  noStrikeE6: bigint;
  claimed: boolean;
  txSignature?: string;
}

export interface PayoutBreakdown {
  payoutE6: bigint;
  matchedCollateralE6: bigint;
  unmatchedRefundE6: bigint;
  isDeadRefund: boolean;
}

export interface LiveVaultOnChain {
  stanceMarket: string;
  phase: "Open" | "ActivatedYes" | "ActivatedNo" | "Settled" | "ExpiredRefund";
  totalDepositedE6: bigint;
  totalClaimedE6: bigint;
  yesStrikesE6: [bigint, bigint, bigint];
  noStrikesE6: [bigint, bigint, bigint];
}

export interface DevnetSnapshot {
  ok: boolean;
  source: "GO_API" | "DEVNET_RPC" | "OFFLINE_FALLBACK";
  slot: number | null;
  pmAmmMarketCount: number | null;
  stanceDeployed: boolean;
  solUsdE6: bigint | null;
  btcUsdE6: bigint | null;
  vaultsByAddress: Record<string, LiveVaultOnChain>;
  fetchedAtMs: number;
  note: string | null;
}
