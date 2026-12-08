package pricing

import (
	"errors"
	"math"
	"math/big"
)

const (
	// MicroScale = 10^6 (1.000000 USD or 100.0000% probability).
	MicroScale uint64 = 1_000_000
	// BpsScale = 10_000 (100.00%).
	BpsScale uint64 = 10_000

	MinProbE6 uint64 = 50_000  // 5.0% floor to prevent degenerate infinite strikes
	MaxProbE6 uint64 = 950_000 // 95.0% ceiling
)

var (
	ErrInvalidSpot  = errors.New("pricing: spot price must be positive")
	ErrInvalidProb  = errors.New("pricing: probability out of (0, 1) bounds")
	ErrInvalidLev   = errors.New("pricing: leverage must be within [1x, 10x]")
	ErrMathOverflow = errors.New("pricing: uint64 arithmetic overflow")
)

// Tier represents Alvin Roth's 3-tier strike truncation (Safe / Fair / Aggressive).
type Tier uint8

const (
	TierSafe Tier = iota
	TierFair
	TierAggressive
)

// TierName returns the human-readable label for a tier.
func (t Tier) String() string {
	switch t {
	case TierSafe:
		return "Safe"
	case TierFair:
		return "Fair"
	case TierAggressive:
		return "Aggressive"
	default:
		return "Unknown"
	}
}

// DefaultTierMoveE6 defines total conditional event gap spread delta_k in micro-units:
//   Safe       = 10.0% total spread (tighter entry, gentler gap)
//   Fair       = 18.0% total spread (central equilibrium)
//   Aggressive = 28.0% total spread (higher convexity / wider jump pricing)
var DefaultTierMoveE6 = [3]uint64{
	100_000, // 0.10
	180_000, // 0.18
	280_000, // 0.28
}

// TierQuote holds a no-arbitrage pair of conditional strikes (F_YES, F_NO) for a tier.
type TierQuote struct {
	Tier         Tier   `json:"tier"`
	Name         string `json:"name"`
	DeltaE6      uint64 `json:"deltaE6"`
	YesStrikeE6  uint64 `json:"yesStrikeE6"`
	NoStrikeE6   uint64 `json:"noStrikeE6"`
	NoArbCheckE6 uint64 `json:"noArbCheckE6"` // p*F_YES + (1-p)*F_NO (must equal SpotE6 +/- 2)
}

// ComputeThreeTierStrikes solves exact no-arbitrage conditional forward strikes in pure integer arithmetic:
//
//	F_YES,k = S_0 * (1 + (1 - p) * delta_k)
//	F_NO,k  = S_0 * (1 - p * delta_k)
//
// Proof: p * F_YES + (1 - p) * F_NO = S_0 * (p + p(1-p)delta + (1-p) - p(1-p)delta) = S_0.
func ComputeThreeTierStrikes(spotE6 uint64, probYesE6 uint64, tierMovesE6 [3]uint64) ([3]TierQuote, error) {
	var out [3]TierQuote
	if spotE6 == 0 {
		return out, ErrInvalidSpot
	}
	if probYesE6 == 0 || probYesE6 >= MicroScale {
		return out, ErrInvalidProb
	}
	p := clampProb(probYesE6)
	oneMinusP := MicroScale - p

	denom := new(big.Int).SetUint64(MicroScale * MicroScale) // 10^12
	spotBig := new(big.Int).SetUint64(spotE6)

	for i := 0; i < 3; i++ {
		delta := tierMovesE6[i]
		if delta == 0 {
			delta = DefaultTierMoveE6[i]
		}
		// upShift = floor(spot * (1 - p) * delta / 10^12)
		upNum := new(big.Int).Mul(spotBig, new(big.Int).SetUint64(oneMinusP))
		upNum.Mul(upNum, new(big.Int).SetUint64(delta))
		upBig := new(big.Int).Quo(upNum, denom)
		if !upBig.IsUint64() {
			return out, ErrMathOverflow
		}
		upShift := upBig.Uint64()
		if spotE6 > math.MaxUint64-upShift {
			return out, ErrMathOverflow
		}

		// downShift = floor(spot * p * delta / 10^12)
		dnNum := new(big.Int).Mul(spotBig, new(big.Int).SetUint64(p))
		dnNum.Mul(dnNum, new(big.Int).SetUint64(delta))
		dnBig := new(big.Int).Quo(dnNum, denom)

		yesStrike := spotE6 + upShift
		var noStrike uint64
		if !dnBig.IsUint64() || dnBig.Uint64() >= spotE6 {
			noStrike = 1
		} else {
			noStrike = spotE6 - dnBig.Uint64()
		}

		// Verify weighted expectation: (p * F_YES + (1-p) * F_NO) / 10^6.
		wYes := new(big.Int).Mul(new(big.Int).SetUint64(p), new(big.Int).SetUint64(yesStrike))
		wNo := new(big.Int).Mul(new(big.Int).SetUint64(oneMinusP), new(big.Int).SetUint64(noStrike))
		weighted := new(big.Int).Add(wYes, wNo)
		weighted.Quo(weighted, new(big.Int).SetUint64(MicroScale))
		if !weighted.IsUint64() {
			return out, ErrMathOverflow
		}

		out[i] = TierQuote{
			Tier:         Tier(i),
			Name:         Tier(i).String(),
			DeltaE6:      delta,
			YesStrikeE6:  yesStrike,
			NoStrikeE6:   noStrike,
			NoArbCheckE6: weighted.Uint64(),
		}
	}
	return out, nil
}

func clampProb(p uint64) uint64 {
	if p < MinProbE6 {
		return MinProbE6
	}
	if p > MaxProbE6 {
		return MaxProbE6
	}
	return p
}

// CrowdTilt describes live matching efficiency & scarce-side desirability (Waggle Signal).
type CrowdTilt struct {
	PrimaryPoolE6      uint64 `json:"primaryPoolE6"`
	CounterpartyPoolE6 uint64 `json:"counterpartyPoolE6"`
	MatchedE6          uint64 `json:"matchedE6"`
	PrimaryFillBps     uint64 `json:"primaryFillBps"`     // 0..10_000 (100% matched = 10_000)
	CounterFillBps     uint64 `json:"counterFillBps"`     // 0..10_000
	ScarceSide         string `json:"scarceSide"`         // "BALANCED" | "PRIMARY" | "COUNTERPARTY"
	TiltBonusBps       uint64 `json:"tiltBonusBps"`       // Extra matching efficiency / incentive signal (0..5_000 bps)
}

// ComputeCrowdTilt calculates live match fill rates and Crowd-Tilt bonus on a branch tier.
func ComputeCrowdTilt(primaryPoolE6, counterpartyPoolE6 uint64) CrowdTilt {
	ct := CrowdTilt{
		PrimaryPoolE6:      primaryPoolE6,
		CounterpartyPoolE6: counterpartyPoolE6,
	}
	if primaryPoolE6 == 0 && counterpartyPoolE6 == 0 {
		ct.ScarceSide = "BALANCED"
		ct.PrimaryFillBps = BpsScale
		ct.CounterFillBps = BpsScale
		return ct
	}
	matched := primaryPoolE6
	if counterpartyPoolE6 < matched {
		matched = counterpartyPoolE6
	}
	ct.MatchedE6 = matched

	if primaryPoolE6 > 0 {
		fill, err := mulDivU64(matched, BpsScale, primaryPoolE6)
		if err == nil {
			ct.PrimaryFillBps = fill
		}
	} else {
		ct.PrimaryFillBps = BpsScale
	}
	if counterpartyPoolE6 > 0 {
		fill, err := mulDivU64(matched, BpsScale, counterpartyPoolE6)
		if err == nil {
			ct.CounterFillBps = fill
		}
	} else {
		ct.CounterFillBps = BpsScale
	}

	// Use big.Int sum so primaryPoolE6 + counterpartyPoolE6 can never wrap uint64.
	totalBig := new(big.Int).Add(
		new(big.Int).SetUint64(primaryPoolE6),
		new(big.Int).SetUint64(counterpartyPoolE6),
	)
	if primaryPoolE6 > counterpartyPoolE6 {
		ct.ScarceSide = "COUNTERPARTY"
		ct.TiltBonusBps = tiltBonusFromDiff(primaryPoolE6-counterpartyPoolE6, totalBig)
	} else if counterpartyPoolE6 > primaryPoolE6 {
		ct.ScarceSide = "PRIMARY"
		ct.TiltBonusBps = tiltBonusFromDiff(counterpartyPoolE6-primaryPoolE6, totalBig)
	} else {
		ct.ScarceSide = "BALANCED"
	}
	return ct
}

func tiltBonusFromDiff(diff uint64, totalBig *big.Int) uint64 {
	if diff == 0 || totalBig.Sign() <= 0 {
		return 0
	}
	num := new(big.Int).Mul(new(big.Int).SetUint64(diff), big.NewInt(5_000))
	bonus := new(big.Int).Quo(num, totalBig)
	if !bonus.IsUint64() {
		return 5_000
	}
	return minU64(5_000, bonus.Uint64())
}

// RumorCrashComparison compares a Standard Isolated Perp vs. an armed Stance position
// under a pre-resolution fake rumor spot wick (dropBps e.g. 1600 = -16.00%).
type RumorCrashComparison struct {
	DepositE6             uint64 `json:"depositE6"`
	LeverageBps           uint64 `json:"leverageBps"`
	MaintenanceMarginBps  uint64 `json:"maintenanceMarginBps"` // e.g., 400 = 4.00% on notional
	RumorDropBps          uint64 `json:"rumorDropBps"`
	LiquidationDropBps    uint64 `json:"liquidationDropBps"` // exact (1/L - MMR) in bps
	StandardPerpEquityE6  uint64 `json:"standardPerpEquityE6"`
	StandardPerpLossE6    uint64 `json:"standardPerpLossE6"`
	StandardPerpLiquidated bool  `json:"standardPerpLiquidated"`
	StanceEquityE6        uint64 `json:"stanceEquityE6"`
	StanceLossE6          uint64 `json:"stanceLossE6"`
	StanceLiquidated      bool   `json:"stanceLiquidated"`
}

// SimulatePreNewsRumorCrash evaluates honest isolated-margin liquidation math for a standard perp
// against an armed Stance position before pm-AMM resolution.
// For a standard L-times leveraged isolated long with maintenance margin ratio MMR (on notional):
//
//	liquidation_drop = (1 / L) - MMR
//
// Example: L = 5x (20% initial margin), MMR = 4% -> liquidated at >= 16.00% adverse wick.
// Example: L = 8x (12.5% initial margin), MMR = 2.5% -> liquidated at >= 10.00% adverse wick.
func SimulatePreNewsRumorCrash(depositE6, leverageBps, mmrBps, rumorDropBps uint64) (RumorCrashComparison, error) {
	var out RumorCrashComparison
	if leverageBps < BpsScale || leverageBps > 10*BpsScale {
		return out, ErrInvalidLev
	}
	// Initial margin fraction in bps = 10_000 * 10_000 / leverageBps.
	imBps := (BpsScale * BpsScale) / leverageBps
	var liqDropBps uint64
	if imBps > mmrBps {
		liqDropBps = imBps - mmrBps
	}

	out = RumorCrashComparison{
		DepositE6:            depositE6,
		LeverageBps:          leverageBps,
		MaintenanceMarginBps: mmrBps,
		RumorDropBps:         rumorDropBps,
		LiquidationDropBps:   liqDropBps,
		// Stance stays completely dormant before pm-AMM resolution: 0 drawdown, never liquidated.
		StanceEquityE6:   depositE6,
		StanceLossE6:     0,
		StanceLiquidated: false,
	}

	if rumorDropBps >= liqDropBps {
		out.StandardPerpLiquidated = true
		out.StandardPerpEquityE6 = 0
		out.StandardPerpLossE6 = depositE6
		return out, nil
	}

	// Unliquidated unrealized loss = deposit * leverage * drop.
	notional, err := mulDivU64(depositE6, leverageBps, BpsScale)
	if err != nil {
		return RumorCrashComparison{}, err
	}
	loss, err := mulDivU64(notional, rumorDropBps, BpsScale)
	if err != nil {
		return RumorCrashComparison{}, err
	}
	if loss >= depositE6 {
		out.StandardPerpLiquidated = true
		out.StandardPerpEquityE6 = 0
		out.StandardPerpLossE6 = depositE6
	} else {
		out.StandardPerpLiquidated = false
		out.StandardPerpLossE6 = loss
		out.StandardPerpEquityE6 = depositE6 - loss
	}
	return out, nil
}

func mulDivU64(a, b, denom uint64) (uint64, error) {
	if denom == 0 || a == 0 || b == 0 {
		return 0, nil
	}
	res := new(big.Int).Mul(new(big.Int).SetUint64(a), new(big.Int).SetUint64(b))
	res.Quo(res, new(big.Int).SetUint64(denom))
	if !res.IsUint64() {
		return 0, ErrMathOverflow
	}
	return res.Uint64(), nil
}

func minU64(a, b uint64) uint64 {
	if a < b {
		return a
	}
	return b
}
