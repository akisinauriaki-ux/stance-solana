package pricing

import (
	"errors"
	"math"
	"math/rand"
	"testing"
)

func TestNoArbitrageIdentity10000Runs(t *testing.T) {
	rng := rand.New(rand.NewSource(20261202))
	for run := 0; run < 10_000; run++ {
		// Random SOL/BTC/ETH spot from $5.00 to $150,000.00 in micro-USD.
		spotE6 := uint64(5_000_000) + uint64(rng.Int63n(149_995_000_000))
		// Random pm-AMM probability in [5%, 95%].
		probE6 := MinProbE6 + uint64(rng.Int63n(int64(MaxProbE6-MinProbE6)))

		quotes, err := ComputeThreeTierStrikes(spotE6, probE6, DefaultTierMoveE6)
		if err != nil {
			t.Fatalf("run %d: unexpected error: %v", run, err)
		}

		for i, q := range quotes {
			if q.YesStrikeE6 <= spotE6 {
				t.Fatalf("run %d tier %d: expected F_YES (%d) > S_0 (%d)", run, i, q.YesStrikeE6, spotE6)
			}
			if q.NoStrikeE6 >= spotE6 {
				t.Fatalf("run %d tier %d: expected F_NO (%d) < S_0 (%d)", run, i, q.NoStrikeE6, spotE6)
			}
			// No-arbitrage identity: |p*F_YES + (1-p)*F_NO - S_0| <= 2 micro-USD (integer floor rounding).
			var diff uint64
			if q.NoArbCheckE6 > spotE6 {
				diff = q.NoArbCheckE6 - spotE6
			} else {
				diff = spotE6 - q.NoArbCheckE6
			}
			if diff > 2 {
				t.Fatalf("run %d tier %d: no-arb violation |%d - %d| = %d > 2", run, i, q.NoArbCheckE6, spotE6, diff)
			}
		}
		// Monotonic strike spacing across tiers: Safe < Fair < Aggressive on YES, reverse on NO.
		if !(quotes[0].YesStrikeE6 < quotes[1].YesStrikeE6 && quotes[1].YesStrikeE6 < quotes[2].YesStrikeE6) {
			t.Fatalf("run %d: YES strikes not strictly increasing: %+v", run, quotes)
		}
		if !(quotes[0].NoStrikeE6 > quotes[1].NoStrikeE6 && quotes[1].NoStrikeE6 > quotes[2].NoStrikeE6) {
			t.Fatalf("run %d: NO strikes not strictly decreasing: %+v", run, quotes)
		}
	}
}

func TestCrowdTiltAndRumorCrashMath(t *testing.T) {
	// $150 Defense Short vs $1,000 Dip-Buyer Long -> $150 matched, 100% fill for Defense, 15% fill for whale.
	ct := ComputeCrowdTilt(150_000_000, 1_000_000_000)
	if ct.MatchedE6 != 150_000_000 || ct.PrimaryFillBps != 10_000 || ct.CounterFillBps != 1_500 {
		t.Fatalf("unexpected crowd tilt: %+v", ct)
	}
	if ct.ScarceSide != "PRIMARY" || ct.TiltBonusBps == 0 {
		t.Fatalf("expected PRIMARY scarce side with positive bonus: %+v", ct)
	}

	// Honest MMR crash math: 5x leverage (20% IM), 4% MMR -> liquidated at 16.00% adverse wick.
	cmp, err := SimulatePreNewsRumorCrash(500_000_000, 50_000, 400, 1_600)
	if err != nil {
		t.Fatalf("SimulatePreNewsRumorCrash failed: %v", err)
	}
	if !cmp.StandardPerpLiquidated || cmp.StandardPerpEquityE6 != 0 {
		t.Fatalf("expected 5x standard perp liquidated on -16%% wick: %+v", cmp)
	}
	if cmp.StanceLiquidated || cmp.StanceEquityE6 != 500_000_000 || cmp.StanceLossE6 != 0 {
		t.Fatalf("expected Stance 0%% drawdown before resolution: %+v", cmp)
	}

	// 8x leverage (12.5% IM), 2.5% MMR -> liquidated at 10.00% adverse wick (-12% destroys it).
	cmp8x, err := SimulatePreNewsRumorCrash(500_000_000, 80_000, 250, 1_200)
	if err != nil {
		t.Fatalf("SimulatePreNewsRumorCrash 8x failed: %v", err)
	}
	if !cmp8x.StandardPerpLiquidated || cmp8x.StanceLiquidated || cmp8x.StanceEquityE6 != 500_000_000 {
		t.Fatalf("unexpected 8x crash comparison: %+v", cmp8x)
	}
}

func TestAdversarialMaxUint64Guards(t *testing.T) {
	t.Parallel()

	// 1. spotE6 + upShift overflow in ComputeThreeTierStrikes must return ErrMathOverflow.
	if _, err := ComputeThreeTierStrikes(math.MaxUint64, 500_000, DefaultTierMoveE6); !errors.Is(err, ErrMathOverflow) {
		t.Fatalf("expected ErrMathOverflow for MaxUint64 spot, got %v", err)
	}

	// 2. primaryPoolE6 + counterpartyPoolE6 must never wrap to 0 in ComputeCrowdTilt.
	bal := ComputeCrowdTilt(math.MaxUint64, math.MaxUint64)
	if bal.ScarceSide != "BALANCED" || bal.PrimaryFillBps != BpsScale || bal.CounterFillBps != BpsScale || bal.TiltBonusBps != 0 {
		t.Fatalf("unexpected MaxUint64 balanced crowd tilt: %+v", bal)
	}
	skewPrimary := ComputeCrowdTilt(math.MaxUint64, 1<<63)
	if skewPrimary.ScarceSide != "COUNTERPARTY" || skewPrimary.TiltBonusBps == 0 || skewPrimary.TiltBonusBps > 5_000 {
		t.Fatalf("unexpected MaxUint64 counterparty-scarce tilt: %+v", skewPrimary)
	}
	skewCounter := ComputeCrowdTilt(1<<63, math.MaxUint64)
	if skewCounter.ScarceSide != "PRIMARY" || skewCounter.TiltBonusBps == 0 || skewCounter.TiltBonusBps > 5_000 {
		t.Fatalf("unexpected MaxUint64 primary-scarce tilt: %+v", skewCounter)
	}

	// 3. Unliquidated rumor crash with MaxUint64 deposit * leverage must return ErrMathOverflow.
	if _, err := SimulatePreNewsRumorCrash(math.MaxUint64, 50_000, 400, 1_000); !errors.Is(err, ErrMathOverflow) {
		t.Fatalf("expected ErrMathOverflow for MaxUint64 rumor crash, got %v", err)
	}

	// 4. mulDivU64 truncation guard must reject results > MaxUint64.
	if _, err := mulDivU64(math.MaxUint64, 2, 1); !errors.Is(err, ErrMathOverflow) {
		t.Fatalf("expected ErrMathOverflow from mulDivU64, got %v", err)
	}
}
