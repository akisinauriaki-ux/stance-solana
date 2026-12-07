import {
  BPS_SCALE,
  DEFAULT_TIER_MOVES_E6,
  MAX_LEV_BPS,
  MAX_PROB_E6,
  MICRO_SCALE,
  MIN_PROB_E6,
  TIER_NAMES,
} from "../constants";
import type {
  CrowdTilt,
  PayoutBreakdown,
  RumorCrashComparison,
  TierIndex,
  TierQuote,
} from "../types";

/** Exact integer floor(a * b / denom) matching Rust programs/stance/src/math.rs */
export function mulDivFloor(a: bigint, b: bigint, denom: bigint): bigint {
  if (a <= 0n || b <= 0n || denom <= 0n) return 0n;
  return (a * b) / denom;
}

/** Exact integer ceil(a * b / denom) matching Rust programs/stance/src/math.rs */
export function mulDivCeil(a: bigint, b: bigint, denom: bigint): bigint {
  if (a <= 0n || b <= 0n || denom <= 0n) return 0n;
  return (a * b + (denom - 1n)) / denom;
}

export function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function absDiff(a: bigint, b: bigint): bigint {
  return a >= b ? a - b : b - a;
}

export function clampProbE6(p: bigint): bigint {
  if (p < MIN_PROB_E6) return MIN_PROB_E6;
  if (p > MAX_PROB_E6) return MAX_PROB_E6;
  return p;
}

/** Mirrors Rust active_risk_stake(deposit_u64, leverage_bps) bit-for-bit. */
export function activeRiskStake(
  depositE6: bigint,
  leverageBps: bigint,
): { riskE6: bigint; bufferE6: bigint } {
  const riskE6 = mulDivFloor(depositE6, leverageBps, MAX_LEV_BPS);
  const bufferE6 = depositE6 > riskE6 ? depositE6 - riskE6 : 0n;
  return { riskE6, bufferE6 };
}

/** Mirrors Rust compute_tau_e6(settlement_e6, strike_e6) bit-for-bit. */
export function computeTauE6(
  settlementE6: bigint,
  strikeE6: bigint,
): { longWins: boolean; tauE6: bigint } {
  if (strikeE6 <= 0n || settlementE6 <= 0n) {
    return { longWins: true, tauE6: 0n };
  }
  const longWins = settlementE6 >= strikeE6;
  const num = absDiff(settlementE6, strikeE6) * MAX_LEV_BPS * MICRO_SCALE;
  const den = strikeE6 * BPS_SCALE;
  const raw = num / den;
  return { longWins, tauE6: raw > MICRO_SCALE ? MICRO_SCALE : raw };
}

/**
 * Mirrors Go engine/pricing/strikes.go:ComputeThreeTierStrikes in exact BigInt:
 *   F_YES,k = S_0 * (1 + (1 - p) * delta_k)
 *   F_NO,k  = S_0 * (1 - p * delta_k)
 * Proof: p * F_YES + (1 - p) * F_NO = S_0 (± 1 micro-unit integer floor).
 */
export function computeThreeTierStrikes(
  spotE6: bigint,
  probYesE6: bigint,
): [TierQuote, TierQuote, TierQuote] {
  const p = clampProbE6(probYesE6);
  const oneMinusP = MICRO_SCALE - p;
  const denom = MICRO_SCALE * MICRO_SCALE;

  const build = (idx: TierIndex): TierQuote => {
    const deltaE6 = DEFAULT_TIER_MOVES_E6[idx];
    const upShift = (spotE6 * oneMinusP * deltaE6) / denom;
    const dnShift = (spotE6 * p * deltaE6) / denom;
    const yesStrikeE6 = spotE6 + upShift;
    const noStrikeE6 = dnShift >= spotE6 ? 1n : spotE6 - dnShift;
    const noArbCheckE6 = (p * yesStrikeE6 + oneMinusP * noStrikeE6) / MICRO_SCALE;
    return {
      tier: idx,
      name: TIER_NAMES[idx],
      deltaE6,
      yesStrikeE6,
      noStrikeE6,
      noArbCheckE6,
    };
  };

  return [build(0), build(1), build(2)];
}

/** Mirrors Go engine/pricing/strikes.go:ComputeCrowdTilt bit-for-bit. */
export function computeCrowdTilt(
  primaryPoolE6: bigint,
  counterpartyPoolE6: bigint,
): CrowdTilt {
  if (primaryPoolE6 <= 0n && counterpartyPoolE6 <= 0n) {
    return {
      primaryPoolE6: 0n,
      counterpartyPoolE6: 0n,
      matchedE6: 0n,
      primaryFillBps: BPS_SCALE,
      counterFillBps: BPS_SCALE,
      scarceSide: "BALANCED",
      tiltBonusBps: 0n,
    };
  }
  const matchedE6 = minBig(primaryPoolE6, counterpartyPoolE6);
  const primaryFillBps =
    primaryPoolE6 > 0n ? mulDivFloor(matchedE6, BPS_SCALE, primaryPoolE6) : BPS_SCALE;
  const counterFillBps =
    counterpartyPoolE6 > 0n ? mulDivFloor(matchedE6, BPS_SCALE, counterpartyPoolE6) : BPS_SCALE;
  const total = primaryPoolE6 + counterpartyPoolE6;

  if (primaryPoolE6 > counterpartyPoolE6) {
    const diff = primaryPoolE6 - counterpartyPoolE6;
    return {
      primaryPoolE6,
      counterpartyPoolE6,
      matchedE6,
      primaryFillBps,
      counterFillBps,
      scarceSide: "COUNTERPARTY",
      tiltBonusBps: minBig(5_000n, mulDivFloor(diff, 5_000n, total)),
    };
  }
  if (counterpartyPoolE6 > primaryPoolE6) {
    const diff = counterpartyPoolE6 - primaryPoolE6;
    return {
      primaryPoolE6,
      counterpartyPoolE6,
      matchedE6,
      primaryFillBps,
      counterFillBps,
      scarceSide: "PRIMARY",
      tiltBonusBps: minBig(5_000n, mulDivFloor(diff, 5_000n, total)),
    };
  }
  return {
    primaryPoolE6,
    counterpartyPoolE6,
    matchedE6,
    primaryFillBps,
    counterFillBps,
    scarceSide: "BALANCED",
    tiltBonusBps: 0n,
  };
}

/** Mirrors Rust compute_ticket_payout with floor on winners and ceil on losers (zero bad debt). */
export function computeTicketPayout(params: {
  depositE6: bigint;
  leverageBps: bigint;
  armedOnWinningBranch: boolean;
  isLongOnWinningBranch: boolean;
  strikeE6: bigint;
  settlementPriceE6: bigint;
  longRiskPoolE6: bigint;
  shortRiskPoolE6: bigint;
}): PayoutBreakdown {
  const {
    depositE6,
    leverageBps,
    armedOnWinningBranch,
    isLongOnWinningBranch,
    strikeE6,
    settlementPriceE6,
    longRiskPoolE6,
    shortRiskPoolE6,
  } = params;

  if (!armedOnWinningBranch) {
    return {
      payoutE6: depositE6,
      matchedCollateralE6: 0n,
      unmatchedRefundE6: depositE6,
      isDeadRefund: true,
    };
  }

  const matchedPool = minBig(longRiskPoolE6, shortRiskPoolE6);
  const mySide = isLongOnWinningBranch ? longRiskPoolE6 : shortRiskPoolE6;
  if (mySide <= 0n || matchedPool <= 0n) {
    return {
      payoutE6: depositE6,
      matchedCollateralE6: 0n,
      unmatchedRefundE6: depositE6,
      isDeadRefund: false,
    };
  }

  const { riskE6, bufferE6 } = activeRiskStake(depositE6, leverageBps);
  const { longWins, tauE6 } = computeTauE6(settlementPriceE6, strikeE6);
  const userWins = (longWins && isLongOnWinningBranch) || (!longWins && !isLongOnWinningBranch);

  if (userWins) {
    const matched = mulDivFloor(riskE6, matchedPool, mySide);
    const unmatched = riskE6 - matched;
    const safe = bufferE6 + unmatched;
    const gain = mulDivFloor(matched, tauE6, MICRO_SCALE);
    return {
      payoutE6: safe + matched + gain,
      matchedCollateralE6: matched,
      unmatchedRefundE6: safe,
      isDeadRefund: false,
    };
  }

  const matched = minBig(riskE6, mulDivCeil(riskE6, matchedPool, mySide));
  const unmatched = riskE6 - matched;
  const safe = bufferE6 + unmatched;
  const loss = minBig(matched, mulDivCeil(matched, tauE6, MICRO_SCALE));
  return {
    payoutE6: safe + (matched - loss),
    matchedCollateralE6: matched,
    unmatchedRefundE6: safe,
    isDeadRefund: false,
  };
}

/**
 * Mirrors Go SimulatePreNewsRumorCrash:
 *   liquidation_drop_bps = floor(10_000 * 10_000 / leverageBps) - mmrBps
 * At 5x (20% IM) and 4% MMR -> liquidated at >= 16.00% adverse wick.
 * At -12% wick on 5x -> -60% equity hit (still painful); at -16% -> 100% LIQUIDATED.
 */
export function simulatePreNewsRumorCrash(
  depositE6: bigint,
  leverageBps: bigint,
  mmrBps: bigint,
  rumorDropBps: bigint,
): RumorCrashComparison {
  const imBps = (BPS_SCALE * BPS_SCALE) / (leverageBps > 0n ? leverageBps : BPS_SCALE);
  const liquidationDropBps = imBps > mmrBps ? imBps - mmrBps : 0n;
  const liquidated = rumorDropBps >= liquidationDropBps;

  let lossE6 = depositE6;
  let equityE6 = 0n;
  if (!liquidated) {
    const rawLoss = mulDivCeil(depositE6 * leverageBps, rumorDropBps, BPS_SCALE * BPS_SCALE);
    lossE6 = minBig(depositE6, rawLoss);
    equityE6 = depositE6 - lossE6;
  }

  return {
    depositE6,
    leverageBps,
    mmrBps,
    rumorDropBps,
    liquidationDropBps,
    standardPerpEquityE6: equityE6,
    standardPerpLossE6: lossE6,
    standardPerpLiquidated: liquidated,
    stanceEquityE6: depositE6,
    stanceLossE6: 0n,
    stanceLiquidated: false,
  };
}

/** Pure BigInt micro-USDC formatter — zero IEEE-754 drift. */
export function formatUsdE6(amountE6: bigint, decimals = 2): string {
  const neg = amountE6 < 0n;
  const abs = neg ? -amountE6 : amountE6;
  const d = Math.max(0, Math.min(6, decimals));
  const scale = 10n ** BigInt(6 - d);
  const rounded = (abs + scale / 2n) / scale;
  const div = 10n ** BigInt(d);
  const whole = rounded / div;
  const frac = rounded % div;
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = neg ? "-" : "";
  if (d === 0) return `${sign}$${wholeStr}`;
  return `${sign}$${wholeStr}.${frac.toString().padStart(d, "0")}`;
}

export function formatSignedUsdE6(amountE6: bigint, decimals = 2): string {
  if (amountE6 > 0n) return `+${formatUsdE6(amountE6, decimals)}`;
  return formatUsdE6(amountE6, decimals);
}

/** Parse strictly non-negative decimal USD string (e.g. "300", "$1,250.50", "0.5") to exact micro-USDC BigInt. */
export function parseUsdInputToE6(raw: string): bigint {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32) return 0n;
  const withoutDollar = trimmed.startsWith("$") ? trimmed.slice(1).trim() : trimmed;
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$|^\.\d+$/.test(withoutDollar)) {
    return 0n;
  }
  const normalized = withoutDollar.replace(/,/g, "");
  const [wholePart = "0", fracRaw = ""] = normalized.split(".");
  const fracPart = fracRaw.slice(0, 6).padEnd(6, "0");
  try {
    return BigInt(wholePart || "0") * MICRO_SCALE + BigInt(fracPart);
  } catch {
    return 0n;
  }
}

/** Exact BigInt decimal formatter for text inputs (floors naturally; never rounds up past bankroll). */
export function formatExactUsdInput(amountE6: bigint): string {
  if (amountE6 <= 0n) return "0";
  const whole = amountE6 / MICRO_SCALE;
  const frac = (amountE6 % MICRO_SCALE).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function formatProbPct(probE6: bigint, decimals = 0): string {
  const clamped = probE6 < 0n ? 0n : probE6 > MICRO_SCALE ? MICRO_SCALE : probE6;
  if (decimals === 0) {
    return `${(clamped + 5_000n) / 10_000n}%`;
  }
  const tenths = (clamped + 500n) / 1_000n;
  return `${tenths / 10n}.${tenths % 10n}%`;
}

export function formatBpsPct(bps: bigint, decimals = 1): string {
  const abs = bps < 0n ? -bps : bps;
  const sign = bps < 0n ? "-" : "";
  if (decimals === 0) return `${sign}${(abs + 50n) / 100n}%`;
  const tenths = (abs + 5n) / 10n;
  return `${sign}${tenths / 10n}.${tenths % 10n}%`;
}
