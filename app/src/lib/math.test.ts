import { describe, expect, it } from "vitest";
import {
  activeRiskStake,
  clampProbE6,
  computeCrowdTilt,
  computeTauE6,
  computeThreeTierStrikes,
  computeTicketPayout,
  formatBpsPct,
  formatExactUsdInput,
  formatProbPct,
  formatSignedUsdE6,
  formatUsdE6,
  mulDivCeil,
  mulDivFloor,
  parseUsdInputToE6,
  simulatePreNewsRumorCrash,
} from "./math";

describe("BigInt integer rounding and risk decomposition", () => {
  it("computes exact floor and ceil division with zero guards", () => {
    expect(mulDivFloor(10n, 1n, 3n)).toBe(3n);
    expect(mulDivCeil(10n, 1n, 3n)).toBe(4n);
    expect(mulDivFloor(9n, 1n, 3n)).toBe(3n);
    expect(mulDivCeil(9n, 1n, 3n)).toBe(3n);
    expect(mulDivFloor(0n, 10n, 3n)).toBe(0n);
    expect(mulDivCeil(10n, 0n, 3n)).toBe(0n);
    expect(mulDivFloor(10n, 2n, 0n)).toBe(0n);
    expect(mulDivCeil(10n, 2n, 0n)).toBe(0n);
  });

  it("decomposes deposit into 5x-normalized risk stake + untouched buffer", () => {
    expect(activeRiskStake(500_000_000n, 20_000n)).toEqual({
      riskE6: 200_000_000n,
      bufferE6: 300_000_000n,
    });
    expect(activeRiskStake(300_000_000n, 50_000n)).toEqual({
      riskE6: 300_000_000n,
      bufferE6: 0n,
    });
    expect(activeRiskStake(1n, 20_000n)).toEqual({
      riskE6: 0n,
      bufferE6: 1n,
    });
  });

  it("clamps probabilities and computes clamped tauE6", () => {
    expect(clampProbE6(10_000n)).toBe(50_000n);
    expect(clampProbE6(990_000n)).toBe(950_000n);
    expect(clampProbE6(620_000n)).toBe(620_000n);

    expect(computeTauE6(0n, 100_000_000n)).toEqual({ longWins: true, tauE6: 0n });
    expect(computeTauE6(110_000_000n, 100_000_000n)).toEqual({
      longWins: true,
      tauE6: 500_000n,
    });
    // +50% move at 5x clamps at 100% (1_000_000n)
    expect(computeTauE6(150_000_000n, 100_000_000n)).toEqual({
      longWins: true,
      tauE6: 1_000_000n,
    });
    expect(computeTauE6(80_000_000n, 100_000_000n)).toEqual({
      longWins: false,
      tauE6: 1_000_000n,
    });
  });
});

describe("Three-tier no-arbitrage strikes and crowd tilt", () => {
  it("satisfies p*F_YES + (1-p)*F_NO = S_0 within 2 micro-USDC and strict tier ordering", () => {
    const spots = [62_700_000n, 185_000_000n, 48_600_000_000n, 150_000_000_000n];
    const probs = [10_000n, 50_000n, 250_000n, 500_000n, 620_000n, 950_000n, 999_000n];

    for (const spot of spots) {
      for (const prob of probs) {
        const quotes = computeThreeTierStrikes(spot, prob);
        for (const q of quotes) {
          expect(q.yesStrikeE6).toBeGreaterThan(spot);
          expect(q.noStrikeE6).toBeLessThan(spot);
          const diff = q.noArbCheckE6 >= spot ? q.noArbCheckE6 - spot : spot - q.noArbCheckE6;
          expect(diff).toBeLessThanOrEqual(2n);
        }
        expect(quotes[0].yesStrikeE6).toBeLessThan(quotes[1].yesStrikeE6);
        expect(quotes[1].yesStrikeE6).toBeLessThan(quotes[2].yesStrikeE6);
        expect(quotes[0].noStrikeE6).toBeGreaterThan(quotes[1].noStrikeE6);
        expect(quotes[1].noStrikeE6).toBeGreaterThan(quotes[2].noStrikeE6);
      }
    }
  });

  it("computes crowd-tilt match fill rates and scarce-side bonus", () => {
    const empty = computeCrowdTilt(0n, 0n);
    expect(empty.scarceSide).toBe("BALANCED");
    expect(empty.primaryFillBps).toBe(10_000n);

    const concrete = computeCrowdTilt(150_000_000n, 1_000_000_000n);
    expect(concrete.matchedE6).toBe(150_000_000n);
    expect(concrete.primaryFillBps).toBe(10_000n);
    expect(concrete.counterFillBps).toBe(1_500n);
    expect(concrete.scarceSide).toBe("PRIMARY");
    expect(concrete.tiltBonusBps).toBeGreaterThan(0n);
    expect(concrete.tiltBonusBps).toBeLessThanOrEqual(5_000n);
  });
});

describe("Payout conservation parity with Rust & Go", () => {
  it("refunds 100% on dead branch and unmatched single-sided pools", () => {
    const dead = computeTicketPayout({
      depositE6: 150_000_000n,
      leverageBps: 50_000n,
      armedOnWinningBranch: false,
      isLongOnWinningBranch: true,
      strikeE6: 67_055_251n,
      settlementPriceE6: 62_641_145n,
      longRiskPoolE6: 300_000_000n,
      shortRiskPoolE6: 200_000_000n,
    });
    expect(dead).toEqual({
      payoutE6: 150_000_000n,
      matchedCollateralE6: 0n,
      unmatchedRefundE6: 150_000_000n,
      isDeadRefund: true,
    });

    const unmatched = computeTicketPayout({
      depositE6: 250_000_000n,
      leverageBps: 30_000n,
      armedOnWinningBranch: true,
      isLongOnWinningBranch: true,
      strikeE6: 100_000_000n,
      settlementPriceE6: 130_000_000n,
      longRiskPoolE6: 150_000_000n,
      shortRiskPoolE6: 0n,
    });
    expect(unmatched.payoutE6).toBe(250_000_000n);
    expect(unmatched.isDeadRefund).toBe(false);
  });

  it("matches verified Devnet Market A settlement ($650 in / $650 out, $0 dust)", () => {
    const strike = 67_055_251n;
    const settle = 62_641_145n;
    const longPool = 300_000_000n;
    const shortPool = 200_000_000n;

    const alice = computeTicketPayout({
      depositE6: 300_000_000n,
      leverageBps: 50_000n,
      armedOnWinningBranch: true,
      isLongOnWinningBranch: true,
      strikeE6: strike,
      settlementPriceE6: settle,
      longRiskPoolE6: longPool,
      shortRiskPoolE6: shortPool,
    });
    const bob = computeTicketPayout({
      depositE6: 200_000_000n,
      leverageBps: 50_000n,
      armedOnWinningBranch: true,
      isLongOnWinningBranch: false,
      strikeE6: strike,
      settlementPriceE6: settle,
      longRiskPoolE6: longPool,
      shortRiskPoolE6: shortPool,
    });
    const carol = computeTicketPayout({
      depositE6: 150_000_000n,
      leverageBps: 50_000n,
      armedOnWinningBranch: false,
      isLongOnWinningBranch: true,
      strikeE6: strike,
      settlementPriceE6: settle,
      longRiskPoolE6: longPool,
      shortRiskPoolE6: shortPool,
    });

    expect(alice.payoutE6).toBe(234_172_200n);
    expect(bob.payoutE6).toBe(265_827_800n);
    expect(carol.payoutE6).toBe(150_000_000n);
    expect(alice.payoutE6 + bob.payoutE6 + carol.payoutE6).toBe(650_000_000n);
  });

  it("conserves micro-USDC with zero bad debt across heterogeneous leverages and dust deposits", () => {
    const positions = [
      { depositE6: 333_333_333n, leverageBps: 50_000n, isLong: true },
      { depositE6: 125_000_007n, leverageBps: 30_000n, isLong: true },
      { depositE6: 17n, leverageBps: 20_000n, isLong: true },
      { depositE6: 210_000_001n, leverageBps: 50_000n, isLong: false },
      { depositE6: 99_999_999n, leverageBps: 20_000n, isLong: false },
      { depositE6: 5n, leverageBps: 50_000n, isLong: false },
    ];

    let longRisk = 0n;
    let shortRisk = 0n;
    let totalDeposited = 0n;
    for (const p of positions) {
      totalDeposited += p.depositE6;
      const { riskE6 } = activeRiskStake(p.depositE6, p.leverageBps);
      if (p.isLong) longRisk += riskE6;
      else shortRisk += riskE6;
    }

    for (const settle of [1n, 50_000_000n, 97_123_456n, 100_000_000n, 113_777_777n, 600_000_000n]) {
      let totalClaimed = 0n;
      for (const p of positions) {
        const res = computeTicketPayout({
          depositE6: p.depositE6,
          leverageBps: p.leverageBps,
          armedOnWinningBranch: true,
          isLongOnWinningBranch: p.isLong,
          strikeE6: 100_000_000n,
          settlementPriceE6: settle,
          longRiskPoolE6: longRisk,
          shortRiskPoolE6: shortRisk,
        });
        totalClaimed += res.payoutE6;
      }
      expect(totalClaimed).toBeLessThanOrEqual(totalDeposited);
      expect(totalDeposited - totalClaimed).toBeLessThanOrEqual(BigInt(positions.length * 2));
    }
  });
});

describe("Rumor crash simulator and USD input parsing/formatting", () => {
  it("models honest isolated-margin liquidation vs zero Stance drawdown", () => {
    const liq5x = simulatePreNewsRumorCrash(300_000_000n, 50_000n, 400n, 1_600n);
    expect(liq5x.liquidationDropBps).toBe(1_600n);
    expect(liq5x.standardPerpLiquidated).toBe(true);
    expect(liq5x.standardPerpEquityE6).toBe(0n);
    expect(liq5x.stanceLiquidated).toBe(false);
    expect(liq5x.stanceEquityE6).toBe(300_000_000n);

    const draw5x = simulatePreNewsRumorCrash(300_000_000n, 50_000n, 400n, 1_200n);
    expect(draw5x.standardPerpLiquidated).toBe(false);
    expect(draw5x.standardPerpLossE6).toBe(180_000_000n);
    expect(draw5x.standardPerpEquityE6).toBe(120_000_000n);
  });

  it("parses strict non-negative USD decimals and rejects malformed inputs", () => {
    expect(parseUsdInputToE6("300")).toBe(300_000_000n);
    expect(parseUsdInputToE6("$1,250.50")).toBe(1_250_500_000n);
    expect(parseUsdInputToE6(".5")).toBe(500_000n);
    expect(parseUsdInputToE6("0.123456789")).toBe(123_456n);

    // Invalid inputs strictly return 0n
    expect(parseUsdInputToE6("")).toBe(0n);
    expect(parseUsdInputToE6("   ")).toBe(0n);
    expect(parseUsdInputToE6("-50")).toBe(0n);
    expect(parseUsdInputToE6("1e6")).toBe(0n);
    expect(parseUsdInputToE6("12,34")).toBe(0n);
    expect(parseUsdInputToE6("12abc")).toBe(0n);
    expect(parseUsdInputToE6("1".repeat(33))).toBe(0n);
  });

  it("formats USD, signed USD, exact inputs, probabilities, and bps without float drift", () => {
    expect(formatUsdE6(1_250_500_000n, 2)).toBe("$1,250.50");
    expect(formatUsdE6(-65_827_800n, 2)).toBe("-$65.83");
    expect(formatUsdE6(48_600_000_000n, 0)).toBe("$48,600");
    expect(formatSignedUsdE6(25_000_000n, 2)).toBe("+$25.00");
    expect(formatSignedUsdE6(-25_000_000n, 2)).toBe("-$25.00");
    expect(formatExactUsdInput(0n)).toBe("0");
    expect(formatExactUsdInput(300_000_000n)).toBe("300");
    expect(formatExactUsdInput(125_500_000n)).toBe("125.5");
    expect(formatExactUsdInput(1_000_001n)).toBe("1.000001");
    expect(formatProbPct(620_000n, 0)).toBe("62%");
    expect(formatProbPct(624_500n, 1)).toBe("62.5%");
    expect(formatBpsPct(1_600n, 0)).toBe("16%");
    expect(formatBpsPct(1_255n, 1)).toBe("12.6%");
  });
});
