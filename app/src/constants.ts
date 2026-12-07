import type { VaultSeed } from "./types";

export const SOLANA_DEVNET_RPC = "https://api.devnet.solana.com";
export const STANCE_PROGRAM_ID = "7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5";
export const PM_AMM_PROGRAM_ID = "EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV";
export const PM_AMM_REGISTRY_PDA = "BRJBwgsW7x9ZESGbmQnhuoK6A9rEVHQ5wBdZjyJ7e8o2";
export const PYTH_SOL_USD_DEVNET = "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE";
export const PYTH_BTC_USD_DEVNET = "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo";
export const DEVNET_DUSDC_MINT = "6kta4BgVao1FJATXB11SPYRRTvrUM8QaAKXxm2ZuFTjf";
export const GITHUB_REPO_URL = "https://github.com/akisinauriaki-ux/stance-solana";

// Verified Solana Devnet proof TX signatures from docs/devnet_e2e_proof.json
export const VERIFIED_DEVNET_PROOFS = [
  {
    label: "Pyth SOL/USD Settle",
    detail: "$650/$650 · $0 dust",
    tx: "KUwiRnp2c1S6YnZJeL8edmYzGdAcgB6SvjhZwJmTPgc7dQ5XD5NEzyZgBEaALxKKZoys3eqswXy8boiH11LyEFV",
  },
  {
    label: "Dead-Branch 100% Refund",
    detail: "$150 -> $150",
    tx: "3UR81jLGVPTXw7nDn242XwHVpxJY8GBrQFp7gBtppbp2Ct3pdBAWgnT3ytxZnH7fE8uz2qDFYM8EYNDPLWsJd9nD",
  },
  {
    label: "Expiry Escape Refund",
    detail: "$50 -> $50",
    tx: "3Quo3QmLCefpfgmrCt9tFqkvo8Tir32WEPwz3EDt36swQA9bMdgfi45UbHPyY3eZWSuku4HBJcmYAKvVXVTFQ2KQ",
  },
  {
    label: "Live FOMC Dual Arm",
    detail: "$120 open",
    tx: "512BPpqWnHizRGn4pbVrxQRwxF8n9mRSYfByV7gsr3d2p7G4gYWwGM9KmBTuCJMnDW4tSM48aSLK9GTb947ANexD",
  },
] as const;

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
    id: "fomc-holds",
    symbol: "FOMC Hold",
    title: "FOMC Holds Rates Steady",
    question: "Bound live zero-CPI to EwanSpark/pmAMM FOMC market (Devnet SOL/USD Pyth settlement).",
    assetPair: "SOL-USD",
    defaultSpotE6: 62_700_000n,
    defaultProbYesE6: 620_000n,
    gicotOffsetSec: 2 * 3600 + 14 * 60 + 9,
    pmAmmMarket: "F1o6PWKLFvite4DuaCUfWY34iKmL6vJQpNu4JoxDJygS",
    pmAmmPool: "4MZbPVZCg4Lqw9MdaVrKudNmDGj5UYBcVgz5mTxir6ut",
    stanceMarket: "AijAsj7EbEpwrPoY3WfNMpo1wVH4mMgCrGd6jw26QdMP",
    stanceVault: "6yHJvGCKPYCnojcf1xLu7J1uydZvPSvwUMXfJNW7ZWok",
    devnetWritable: true,
    baseYesLongRiskE6: [1_200_000_000n, 2_400_000_000n, 900_000_000n],
    baseYesShortRiskE6: [1_450_000_000n, 2_900_000_000n, 1_100_000_000n],
    baseNoLongRiskE6: [1_600_000_000n, 2_750_000_000n, 1_050_000_000n],
    baseNoShortRiskE6: [1_100_000_000n, 1_950_000_000n, 800_000_000n],
  },
  {
    id: "us-cpi",
    symbol: "US CPI ≥3.1%",
    title: "US CPI YoY ≥ 3.1%",
    question: "Bound live zero-CPI to EwanSpark/pmAMM CPI market (Devnet BTC/USD Pyth settlement).",
    assetPair: "BTC-USD",
    defaultSpotE6: 48_600_000_000n,
    defaultProbYesE6: 450_000n,
    gicotOffsetSec: 5 * 3600 + 42 * 60 + 30,
    pmAmmMarket: "9SfdmFVnXT6yQCqu2qMkw7Hi2LH6ozgnnMnXTHHtXjML",
    pmAmmPool: "C5PpXkWyP8bpRXdfCZcVfPa99Mm14EtkBMymUyvniwG4",
    stanceMarket: "6gTcMaPzf37UzkeQNe3Jrn1uNNzy6UWCwR7prYU5H1EJ",
    stanceVault: "FjcR2X4j2i1j3vJaUnRn5JQKwsfvr8Do7ywbY5wfEsrW",
    devnetWritable: true,
    baseYesLongRiskE6: [2_100_000_000n, 3_200_000_000n, 1_500_000_000n],
    baseYesShortRiskE6: [2_000_000_000n, 3_600_000_000n, 1_400_000_000n],
    baseNoLongRiskE6: [2_300_000_000n, 3_100_000_000n, 1_300_000_000n],
    baseNoShortRiskE6: [1_900_000_000n, 2_850_000_000n, 1_200_000_000n],
  },
  {
    id: "sol-etf",
    symbol: "SOL ETF Proof",
    title: "SOL ETF Inflows > $250M (Devnet Settled Proof)",
    question: "Settled live on Devnet via Pyth SOL/USD ($62.64) — $650.00 deposited, $650.00 claimed.",
    assetPair: "SOL-USD",
    defaultSpotE6: 62_641_145n,
    defaultProbYesE6: 600_000n,
    gicotOffsetSec: 9 * 3600 + 18 * 60 + 45,
    pmAmmMarket: "2BAxzXNgixHttb62zzudshiFGWiAJxXL1XG22iKkFSkM",
    pmAmmPool: "7RtB7xZnmgYcRhNiofLsaKjKAUuVwKuCXU63cjbvdHLz",
    stanceMarket: "A2cryU5BL6aknqQw29Bu2Naj5VcvoErRgHivNXGdt5nu",
    stanceVault: "2EzYwTWEmNtDoSNtZDFK7r8DpGZLSV9Zpmh1wi1hiBw4",
    devnetWritable: false,
    baseYesLongRiskE6: [950_000_000n, 1_850_000_000n, 720_000_000n],
    baseYesShortRiskE6: [1_250_000_000n, 2_100_000_000n, 850_000_000n],
    baseNoLongRiskE6: [1_400_000_000n, 2_200_000_000n, 900_000_000n],
    baseNoShortRiskE6: [800_000_000n, 1_350_000_000n, 600_000_000n],
  },
];

export function solanaExplorerAddressUrl(pubkey: string): string {
  return `https://explorer.solana.com/address/${pubkey}?cluster=devnet`;
}

export function solanaExplorerTxUrl(sig: string): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

export function shortenKey(key: string, left = 5, right = 4): string {
  if (key.length <= left + right + 1) return key;
  return `${key.slice(0, left)}…${key.slice(-right)}`;
}
