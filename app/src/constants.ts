import type { VaultSeed } from "./types";

export const SOLANA_DEVNET_RPC = "https://api.devnet.solana.com";
export const STANCE_PROGRAM_ID = "7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5";
export const PM_AMM_PROGRAM_ID = "EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV";
export const GITHUB_REPO_URL = "https://github.com/akisinauriaki-ux/stance-solana";

export const INITIAL_BANKROLL_E6 = 1_000_000_000n; // $1,000.000000 micro-USDC
export const DEFAULT_MMR_BPS = 400n; // 4.00% isolated-margin maintenance margin ratio

export const MICRO_SCALE = 1_000_000n;
export const BPS_SCALE = 10_000n;
export const MIN_LEV_BPS = 10_000n;
export const MAX_LEV_BPS = 50_000n;
export const MIN_PROB_E6 = 50_000n;
export const MAX_PROB_E6 = 950_000n;

export const DEFAULT_TIER_MOVES_E6: readonly [bigint, bigint, bigint] = [
  100_000n, // Safe: 10.0% conditional spread
  180_000n, // Fair: 18.0% conditional spread
  280_000n, // Aggressive: 28.0% conditional spread
];

export const TIER_NAMES = ["Safe", "Fair", "Aggressive"] as const;
export const LEVERAGE_OPTIONS_BPS = [20_000n, 30_000n, 50_000n] as const;

export const VAULT_SEEDS: readonly VaultSeed[] = [
  {
    id: "sol-etf",
    symbol: "SOL ETF",
    title: "SOL Spot ETF Approval",
    question: "Will a US spot SOL ETF receive SEC approval before expiry?",
    assetPair: "SOL-USD",
    defaultSpotE6: 184_500_000n,
    defaultProbYesE6: 640_000n,
    gicotOffsetSec: 2 * 3600 + 14 * 60 + 9,
    baseYesLongRiskE6: [1_200_000_000n, 2_400_000_000n, 900_000_000n],
    baseYesShortRiskE6: [1_450_000_000n, 2_900_000_000n, 1_100_000_000n],
    baseNoLongRiskE6: [1_600_000_000n, 2_750_000_000n, 1_050_000_000n],
    baseNoShortRiskE6: [1_100_000_000n, 1_950_000_000n, 800_000_000n],
  },
  {
    id: "fomc-cut",
    symbol: "FOMC Cut",
    title: "FOMC 25 bps Rate Cut",
    question: "Will the Federal Reserve cut rates by ≥ 25 bps at the meeting?",
    assetPair: "BTC-USD",
    defaultSpotE6: 94_200_000_000n,
    defaultProbYesE6: 520_000n,
    gicotOffsetSec: 5 * 3600 + 42 * 60 + 30,
    baseYesLongRiskE6: [2_100_000_000n, 3_200_000_000n, 1_500_000_000n],
    baseYesShortRiskE6: [2_000_000_000n, 3_600_000_000n, 1_400_000_000n],
    baseNoLongRiskE6: [2_300_000_000n, 3_100_000_000n, 1_300_000_000n],
    baseNoShortRiskE6: [1_900_000_000n, 2_850_000_000n, 1_200_000_000n],
  },
  {
    id: "firedancer",
    symbol: "Firedancer",
    title: "Firedancer Mainnet v1",
    question: "Will full Firedancer reach ≥ 10% mainnet validator stake by cutoff?",
    assetPair: "SOL-USD",
    defaultSpotE6: 184_500_000n,
    defaultProbYesE6: 710_000n,
    gicotOffsetSec: 9 * 3600 + 18 * 60 + 45,
    baseYesLongRiskE6: [950_000_000n, 1_850_000_000n, 720_000_000n],
    baseYesShortRiskE6: [1_250_000_000n, 2_100_000_000n, 850_000_000n],
    baseNoLongRiskE6: [1_400_000_000n, 2_200_000_000n, 900_000_000n],
    baseNoShortRiskE6: [800_000_000n, 1_350_000_000n, 600_000_000n],
  },
];

export function solanaExplorerAddressUrl(pubkey: string): string {
  return `https://explorer.solana.com/address/${pubkey}?cluster=devnet`;
}

export function shortenKey(key: string, left = 5, right = 4): string {
  if (key.length <= left + right + 1) return key;
  return `${key.slice(0, left)}…${key.slice(-right)}`;
}
