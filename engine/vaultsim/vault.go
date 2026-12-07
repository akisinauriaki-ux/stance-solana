package vaultsim

import (
	"errors"
	"fmt"
	"math"
	"math/big"

	"stance-engine/pricing"
)

const (
	BpsScale uint64 = 10_000
	MinLev   uint16 = 10_000 // 1.0x
	MaxLev   uint16 = 50_000 // 5.0x
)

// MarketPhase mirrors Anchor's on-chain MarketPhase FSM exactly.
type MarketPhase uint8

const (
	PhaseOpen MarketPhase = iota
	PhaseGicotLocked
	PhaseActivatedYes
	PhaseActivatedNo
	PhaseSettled
)

func (p MarketPhase) String() string {
	switch p {
	case PhaseOpen:
		return "OPEN"
	case PhaseGicotLocked:
		return "GICOT_LOCKED"
	case PhaseActivatedYes:
		return "ACTIVATED_YES"
	case PhaseActivatedNo:
		return "ACTIVATED_NO"
	case PhaseSettled:
		return "SETTLED"
	default:
		return "UNKNOWN"
	}
}

var (
	ErrGicotPassed       = errors.New("vault: GICOT cutoff already passed")
	ErrBeforeGicot       = errors.New("vault: market cannot resolve before GICOT")
	ErrInvalidDeposit    = errors.New("vault: deposit must be positive")
	ErrNoBranchArmed     = errors.New("vault: must arm YES, NO, or both")
	ErrInvalidTier       = errors.New("vault: tier must be 0, 1, or 2")
	ErrInvalidLeverage   = errors.New("vault: leverage must be in [10_000, 50_000] bps")
	ErrDuplicateTicket   = errors.New("vault: position_id already exists for owner")
	ErrTicketNotFound    = errors.New("vault: ticket not found")
	ErrInvalidPhase      = errors.New("vault: invalid market phase for operation")
	ErrAlreadyClaimed    = errors.New("vault: ticket already claimed")
	ErrInvalidSettlement = errors.New("vault: settlement price must be positive")
	ErrInvalidTimestamps = errors.New("vault: must satisfy gicot_ts < resolution_ts < settlement_ts")
	ErrInvalidStrike     = errors.New("vault: strikes must be positive")
)

// TicketKey uniquely identifies a StancePosition PDA: (owner, position_id).
type TicketKey struct {
	Owner      string
	PositionID uint64
}

// Position mirrors Anchor's StancePosition PDA account bit-for-bit.
type Position struct {
	MarketID       string `json:"marketId"`
	Owner          string `json:"owner"`
	PositionID     uint64 `json:"positionId"`
	DepositE6      uint64 `json:"depositE6"`
	YesArmed       bool   `json:"yesArmed"`
	YesIsLong      bool   `json:"yesIsLong"`
	YesTier        uint8  `json:"yesTier"`
	YesLeverageBps uint16 `json:"yesLeverageBps"`
	NoArmed        bool   `json:"noArmed"`
	NoIsShort      bool   `json:"noIsShort"`
	NoTier         uint8  `json:"noTier"`
	NoLeverageBps  uint16 `json:"noLeverageBps"`
	Claimed        bool   `json:"claimed"`
}

// ArmRequest specifies parameters for opening a StancePosition ticket.
type ArmRequest struct {
	Owner          string `json:"owner"`
	PositionID     uint64 `json:"positionId"`
	DepositE6      uint64 `json:"depositE6"`
	YesArmed       bool   `json:"yesArmed"`
	YesIsLong      bool   `json:"yesIsLong"`
	YesTier        uint8  `json:"yesTier"`
	YesLeverageBps uint16 `json:"yesLeverageBps"`
	NoArmed        bool   `json:"noArmed"`
	NoIsShort      bool   `json:"noIsShort"`
	NoTier         uint8  `json:"noTier"`
	NoLeverageBps  uint16 `json:"noLeverageBps"`
}

// ClaimReceipt details the exact conserved settlement payout for a ticket.
type ClaimReceipt struct {
	Owner              string `json:"owner"`
	PositionID         uint64 `json:"positionId"`
	DepositE6          uint64 `json:"depositE6"`
	ActiveBranch       string `json:"activeBranch"` // "YES" | "NO" | "DEAD_REFUND"
	MatchedCollateral  uint64 `json:"matchedCollateralE6"`
	UnmatchedRefund    uint64 `json:"unmatchedRefundE6"`
	SignedPnLE6        int64  `json:"signedPnlE6"`
	PayoutE6           uint64 `json:"payoutE6"`
	FullDeadBranchBack bool   `json:"fullDeadBranchRefund"`
}

// Vault mirrors Anchor's StanceMarket PDA account bit-for-bit.
type Vault struct {
	ID              string      `json:"id"`
	Title           string      `json:"title"`
	PmAmmMarketKey  string      `json:"pmAmmMarketKey"`
	PmAmmPoolKey    string      `json:"pmAmmPoolKey"`
	GicotTS         int64       `json:"gicots"`
	ResolutionTS    int64       `json:"resolutionTs"`
	SettlementTS    int64       `json:"settlementTs"`
	SpotAnchorE6    uint64      `json:"spotAnchorE6"`
	ProbYesE6       uint64      `json:"probYesE6"`
	YesStrikesE6    [3]uint64   `json:"yesStrikesE6"`
	NoStrikesE6     [3]uint64   `json:"noStrikesE6"`
	Phase           MarketPhase `json:"phase"`
	WinningYes      bool        `json:"winningYes"`
	SettlementE6    uint64      `json:"settlementE6"`

	// Per-tier O(1) risk-weighted pools (micro-USDC at MaxLev 5x risk-equivalent units),
	// mirroring Anchor's StanceMarket PDA fields bit-for-bit.
	YesLongPool  [3]uint64 `json:"yesLongPool"`
	YesShortPool [3]uint64 `json:"yesShortPool"`
	NoShortPool  [3]uint64 `json:"noShortPool"`
	NoLongPool   [3]uint64 `json:"noLongPool"`

	YesLongRisk  [3]uint64 `json:"yesLongRisk"`
	YesShortRisk [3]uint64 `json:"yesShortRisk"`
	NoShortRisk  [3]uint64 `json:"noShortRisk"`
	NoLongRisk   [3]uint64 `json:"noLongRisk"`

	TotalDeposited uint64 `json:"totalDepositedE6"`
	TotalClaimed   uint64 `json:"totalClaimedE6"`

	Positions map[TicketKey]*Position `json:"-"`
}

// NewVault initializes a new isolated StanceMarket vault for one EwanSpark/pmAMM event.
func NewVault(
	id, title, pmMarket, pmPool string,
	gicotTS, resolutionTS, settlementTS int64,
	spotAnchorE6, probYesE6 uint64,
) (*Vault, error) {
	if !(gicotTS < resolutionTS && resolutionTS < settlementTS) {
		return nil, ErrInvalidTimestamps
	}
	quotes, err := pricing.ComputeThreeTierStrikes(spotAnchorE6, probYesE6, pricing.DefaultTierMoveE6)
	if err != nil {
		return nil, err
	}
	v := &Vault{
		ID:             id,
		Title:          title,
		PmAmmMarketKey: pmMarket,
		PmAmmPoolKey:   pmPool,
		GicotTS:        gicotTS,
		ResolutionTS:   resolutionTS,
		SettlementTS:   settlementTS,
		SpotAnchorE6:   spotAnchorE6,
		ProbYesE6:      probYesE6,
		YesStrikesE6:   [3]uint64{quotes[0].YesStrikeE6, quotes[1].YesStrikeE6, quotes[2].YesStrikeE6},
		NoStrikesE6:    [3]uint64{quotes[0].NoStrikeE6, quotes[1].NoStrikeE6, quotes[2].NoStrikeE6},
		Phase:          PhaseOpen,
		Positions:      make(map[TicketKey]*Position),
	}
	return v, nil
}

// UpdateStrikes refreshes the 3-tier strikes while OPEN and strictly before GICOT.
func (v *Vault) UpdateStrikes(nowTS int64, spotE6, probYesE6 uint64) error {
	if v.Phase != PhaseOpen || nowTS >= v.GicotTS {
		return ErrGicotPassed
	}
	quotes, err := pricing.ComputeThreeTierStrikes(spotE6, probYesE6, pricing.DefaultTierMoveE6)
	if err != nil {
		return err
	}
	v.SpotAnchorE6 = spotE6
	v.ProbYesE6 = probYesE6
	for i := 0; i < 3; i++ {
		v.YesStrikesE6[i] = quotes[i].YesStrikeE6
		v.NoStrikesE6[i] = quotes[i].NoStrikeE6
	}
	return nil
}

// ArmStance locks one USDC deposit for ticket (owner, position_id), arming YES, NO, or Dual Stance.
func (v *Vault) ArmStance(nowTS int64, req ArmRequest) (*Position, error) {
	if v.Phase != PhaseOpen || nowTS >= v.GicotTS {
		return nil, ErrGicotPassed
	}
	if req.DepositE6 == 0 {
		return nil, ErrInvalidDeposit
	}
	if !req.YesArmed && !req.NoArmed {
		return nil, ErrNoBranchArmed
	}
	if req.YesArmed {
		if req.YesTier > 2 {
			return nil, ErrInvalidTier
		}
		if req.YesLeverageBps < MinLev || req.YesLeverageBps > MaxLev {
			return nil, ErrInvalidLeverage
		}
	}
	if req.NoArmed {
		if req.NoTier > 2 {
			return nil, ErrInvalidTier
		}
		if req.NoLeverageBps < MinLev || req.NoLeverageBps > MaxLev {
			return nil, ErrInvalidLeverage
		}
	}
	key := TicketKey{Owner: req.Owner, PositionID: req.PositionID}
	if _, exists := v.Positions[key]; exists {
		return nil, ErrDuplicateTicket
	}

	pos := &Position{
		MarketID:       v.ID,
		Owner:          req.Owner,
		PositionID:     req.PositionID,
		DepositE6:      req.DepositE6,
		YesArmed:       req.YesArmed,
		YesIsLong:      req.YesIsLong,
		YesTier:        req.YesTier,
		YesLeverageBps: req.YesLeverageBps,
		NoArmed:        req.NoArmed,
		NoIsShort:      req.NoIsShort,
		NoTier:         req.NoTier,
		NoLeverageBps:  req.NoLeverageBps,
	}

	// Update per-branch deposit & O(1) risk pools. Dual Stance safely updates BOTH YES and NO
	// pools using the single deposit because YES and NO are mutually exclusive.
	if pos.YesArmed {
		yesRisk, _ := ActiveRiskStake(pos.DepositE6, pos.YesLeverageBps)
		if pos.YesIsLong {
			v.YesLongPool[pos.YesTier] += pos.DepositE6
			v.YesLongRisk[pos.YesTier] += yesRisk
		} else {
			v.YesShortPool[pos.YesTier] += pos.DepositE6
			v.YesShortRisk[pos.YesTier] += yesRisk
		}
	}
	if pos.NoArmed {
		noRisk, _ := ActiveRiskStake(pos.DepositE6, pos.NoLeverageBps)
		if pos.NoIsShort {
			v.NoShortPool[pos.NoTier] += pos.DepositE6
			v.NoShortRisk[pos.NoTier] += noRisk
		} else {
			v.NoLongPool[pos.NoTier] += pos.DepositE6
			v.NoLongRisk[pos.NoTier] += noRisk
		}
	}

	v.TotalDeposited += pos.DepositE6
	v.Positions[key] = pos
	return pos, nil
}

// DisarmStance cancels a ticket cleanly and refunds 100% of deposit_u64 while strictly before GICOT.
func (v *Vault) DisarmStance(nowTS int64, owner string, positionID uint64) (uint64, error) {
	if v.Phase != PhaseOpen || nowTS >= v.GicotTS {
		return 0, ErrGicotPassed
	}
	key := TicketKey{Owner: owner, PositionID: positionID}
	pos, exists := v.Positions[key]
	if !exists {
		return 0, ErrTicketNotFound
	}
	if pos.YesArmed {
		yesRisk, _ := ActiveRiskStake(pos.DepositE6, pos.YesLeverageBps)
		if pos.YesIsLong {
			v.YesLongPool[pos.YesTier] -= pos.DepositE6
			v.YesLongRisk[pos.YesTier] -= yesRisk
		} else {
			v.YesShortPool[pos.YesTier] -= pos.DepositE6
			v.YesShortRisk[pos.YesTier] -= yesRisk
		}
	}
	if pos.NoArmed {
		noRisk, _ := ActiveRiskStake(pos.DepositE6, pos.NoLeverageBps)
		if pos.NoIsShort {
			v.NoShortPool[pos.NoTier] -= pos.DepositE6
			v.NoShortRisk[pos.NoTier] -= noRisk
		} else {
			v.NoLongPool[pos.NoTier] -= pos.DepositE6
			v.NoLongRisk[pos.NoTier] -= noRisk
		}
	}
	v.TotalDeposited -= pos.DepositE6
	delete(v.Positions, key)
	return pos.DepositE6, nil
}

// SyncResolution reads binary outcome from EwanSpark/pmAMM and transitions the vault atomically.
func (v *Vault) SyncResolution(nowTS int64, pmResolved, pmOutcomeSet, pmWinningYes bool) error {
	if nowTS < v.GicotTS {
		return ErrBeforeGicot
	}
	if v.Phase != PhaseOpen && v.Phase != PhaseGicotLocked {
		return ErrInvalidPhase
	}
	if !pmResolved || !pmOutcomeSet {
		return fmt.Errorf("%w: pm-AMM market not resolved yet", ErrInvalidPhase)
	}
	v.WinningYes = pmWinningYes
	if pmWinningYes {
		v.Phase = PhaseActivatedYes
	} else {
		v.Phase = PhaseActivatedNo
	}
	return nil
}

// SettleMarket locks the post-event spot price and opens exact payout claims.
func (v *Vault) SettleMarket(nowTS int64, settlementPriceE6 uint64) error {
	if v.Phase != PhaseActivatedYes && v.Phase != PhaseActivatedNo {
		return ErrInvalidPhase
	}
	if nowTS < v.SettlementTS {
		return fmt.Errorf("%w: before settlement_ts", ErrInvalidPhase)
	}
	if settlementPriceE6 == 0 {
		return ErrInvalidSettlement
	}
	v.SettlementE6 = settlementPriceE6
	v.Phase = PhaseSettled
	return nil
}

// TierPoolLeverageBps defines the uniform pool settlement leverage (5.0x = 50_000 bps)
// OR each participant's effective capped exposure!
// IMPORTANT CONSERVATION INVARIANT:
// If Longs and Shorts inside the SAME tier pool settle with DIFFERENT leverage multipliers,
// a Long with 5x could claim more than a Short with 2x lost!
// Therefore, exact zero-bad-debt conservation computes the pool transfer ratio tau in [-1, +1]
// using a single deterministic pool transfer ratio tau_k derived from the tier's uniform settlement
// leverage (5x = 50_000 bps) OR scaling each position's active matched collateral by (leverage / max_lev)!
//
// Scaling active matched stake by `effective_stake = deposit * leverage_bps / MaxLev` gives BOTH:
//   1. Exact user-chosen leverage (1x, 2x, 3x, 5x), AND
//   2. 100.00% mathematical conservation across heterogeneous leverages!
// Let's check the algebra:
//   - Suppose Alice deposits $500 at 2x -> her active risk budget at 5x pool rate is $200
//     (and $300 is her untouched safety buffer!).
//   - When SOL moves +10% above strike:
//     * At 5x pool rate, tau = +50%.
//     * Alice wins +50% * $200 = +$100 (= +20% on her $500 = exact 2x leverage!).
//     * Her losing counterparty with $200 active risk budget loses -$100 (exact 1-for-1 conservation!).
//   - When SOL moves -10% below strike:
//     * Alice loses -$100 (her $300 buffer + $100 remaining = $400 returned).
//   - Even if SOL drops -99%:
//     * Pool tau clamps at -100% -> Alice loses at most $200 (her 2x risk cap) or full $500 at 5x,
//       and NEVER exceeds matched counterparty collateral -> ZERO BAD DEBT ALWAYS!
//
// THIS IS A MASSIVE QUANT DESIGN INSIGHT — identical in both Go and Anchor Rust!

// ActiveRiskStake converts a deposit + chosen leverage (1x..5x) into exact risk-equivalent units
// against the 5x pool rate so heterogeneous leverages conserve micro-USDC 100% exactly!
func ActiveRiskStake(depositE6 uint64, leverageBps uint16) (riskStakeE6, reserveBufferE6 uint64) {
	riskStakeE6 = mulDivU64(depositE6, uint64(leverageBps), uint64(MaxLev))
	reserveBufferE6 = depositE6 - riskStakeE6
	return riskStakeE6, reserveBufferE6
}

// ComputePayout computes the exact conserved settlement payout for a ticket without mutating state.
func (v *Vault) ComputePayout(pos *Position) (ClaimReceipt, error) {
	if v.Phase != PhaseSettled {
		return ClaimReceipt{}, ErrInvalidPhase
	}
	rcpt := ClaimReceipt{
		Owner:      pos.Owner,
		PositionID: pos.PositionID,
		DepositE6:  pos.DepositE6,
	}

	// Determine whether this ticket is active on the realized branch.
	if v.WinningYes {
		if !pos.YesArmed {
			rcpt.ActiveBranch = "DEAD_REFUND"
			rcpt.UnmatchedRefund = pos.DepositE6
			rcpt.PayoutE6 = pos.DepositE6
			rcpt.FullDeadBranchBack = true
			return rcpt, nil
		}
		rcpt.ActiveBranch = "YES"
		return v.settleBranch(pos, true, pos.YesIsLong, pos.YesTier, pos.YesLeverageBps, rcpt)
	}

	// Winning outcome is NO.
	if !pos.NoArmed {
		rcpt.ActiveBranch = "DEAD_REFUND"
		rcpt.UnmatchedRefund = pos.DepositE6
		rcpt.PayoutE6 = pos.DepositE6
		rcpt.FullDeadBranchBack = true
		return rcpt, nil
	}
	rcpt.ActiveBranch = "NO"
	// Note: for NO branch, Defense = Short (no_is_short = true -> profits when S_T < F_NO),
	// Counterparty = Long (no_is_short = false -> profits when S_T > F_NO).
	isLong := !pos.NoIsShort
	return v.settleBranch(pos, false, isLong, pos.NoTier, pos.NoLeverageBps, rcpt)
}

// BranchRiskTotals sums exact ActiveRiskStake across all positions on a given branch and tier.
func (v *Vault) BranchRiskTotals(isYes bool, tier uint8) (longRiskE6, shortRiskE6 uint64) {
	for _, p := range v.Positions {
		if isYes && p.YesArmed && p.YesTier == tier {
			risk, _ := ActiveRiskStake(p.DepositE6, p.YesLeverageBps)
			if p.YesIsLong {
				longRiskE6 += risk
			} else {
				shortRiskE6 += risk
			}
		} else if !isYes && p.NoArmed && p.NoTier == tier {
			risk, _ := ActiveRiskStake(p.DepositE6, p.NoLeverageBps)
			if p.NoIsShort {
				shortRiskE6 += risk
			} else {
				longRiskE6 += risk
			}
		}
	}
	return longRiskE6, shortRiskE6
}

func (v *Vault) settleBranch(
	pos *Position,
	isYes bool,
	isLong bool,
	tier uint8,
	leverageBps uint16,
	rcpt ClaimReceipt,
) (ClaimReceipt, error) {
	var strikeE6 uint64
	if isYes {
		strikeE6 = v.YesStrikesE6[tier]
	} else {
		strikeE6 = v.NoStrikesE6[tier]
	}
	if strikeE6 == 0 {
		return rcpt, ErrInvalidStrike
	}

	riskStake, reserveBuf := ActiveRiskStake(pos.DepositE6, leverageBps)
	var longRiskTotal, shortRiskTotal uint64
	if isYes {
		longRiskTotal = v.YesLongRisk[tier]
		shortRiskTotal = v.YesShortRisk[tier]
	} else {
		longRiskTotal = v.NoLongRisk[tier]
		shortRiskTotal = v.NoShortRisk[tier]
	}

	matchedPool := longRiskTotal
	if shortRiskTotal < matchedPool {
		matchedPool = shortRiskTotal
	}
	var mySidePool uint64
	if isLong {
		mySidePool = longRiskTotal
	} else {
		mySidePool = shortRiskTotal
	}

	// Compute clamped pool transfer ratio tau in [0, 1_000_000] (micro-scale) using MaxLev (5x).
	var diff uint64
	longWins := v.SettlementE6 >= strikeE6
	if longWins {
		diff = v.SettlementE6 - strikeE6
	} else {
		diff = strikeE6 - v.SettlementE6
	}

	num := new(big.Int).SetUint64(diff)
	num.Mul(num, new(big.Int).SetUint64(uint64(MaxLev)))
	num.Mul(num, new(big.Int).SetUint64(pricing.MicroScale))
	den := new(big.Int).Mul(new(big.Int).SetUint64(strikeE6), new(big.Int).SetUint64(BpsScale))
	tauBig := new(big.Int).Quo(num, den)
	tauE6 := pricing.MicroScale
	if tauBig.IsUint64() && tauBig.Uint64() < tauE6 {
		tauE6 = tauBig.Uint64()
	}

	// Vault-favoring integer rounding guarantees exact conservation across ANY number of wallets
	// and ANY dust deposits:
	//   Winners: floor(riskStake * matchedPool / mySidePool) and floor(matched * tau / 1e6)
	//   Losers:  ceil(riskStake * matchedPool / mySidePool)  and ceil(matched * tau / 1e6)
	// Proof: sum(winner_gains) <= M * tau <= sum(loser_losses) -> 0 bad debt ALWAYS.
	userWins := (longWins && isLong) || (!longWins && !isLong)
	if mySidePool == 0 || matchedPool == 0 {
		rcpt.MatchedCollateral = 0
		rcpt.UnmatchedRefund = pos.DepositE6
		rcpt.SignedPnLE6 = 0
		rcpt.PayoutE6 = pos.DepositE6
		return rcpt, nil
	}

	if userWins {
		matchedRisk := mulDivU64(riskStake, matchedPool, mySidePool)
		unmatchedRisk := riskStake - matchedRisk
		safeUntouched := reserveBuf + unmatchedRisk
		gain := mulDivU64(matchedRisk, tauE6, pricing.MicroScale)

		rcpt.MatchedCollateral = matchedRisk
		rcpt.UnmatchedRefund = safeUntouched
		if gain <= math.MaxInt64 {
			rcpt.SignedPnLE6 = int64(gain)
		} else {
			rcpt.SignedPnLE6 = math.MaxInt64
		}
		rcpt.PayoutE6 = safeUntouched + matchedRisk + gain
		return rcpt, nil
	}

	matchedRisk := mulDivCeilU64(riskStake, matchedPool, mySidePool)
	if matchedRisk > riskStake {
		matchedRisk = riskStake
	}
	unmatchedRisk := riskStake - matchedRisk
	safeUntouched := reserveBuf + unmatchedRisk
	loss := mulDivCeilU64(matchedRisk, tauE6, pricing.MicroScale)
	if loss > matchedRisk {
		loss = matchedRisk
	}

	rcpt.MatchedCollateral = matchedRisk
	rcpt.UnmatchedRefund = safeUntouched
	if loss <= math.MaxInt64 {
		rcpt.SignedPnLE6 = -int64(loss)
	} else {
		rcpt.SignedPnLE6 = -math.MaxInt64
	}
	rcpt.PayoutE6 = safeUntouched + (matchedRisk - loss)
	return rcpt, nil
}

// ClaimPayout marks a ticket claimed, records vault outflow, and returns the exact ClaimReceipt.
func (v *Vault) ClaimPayout(owner string, positionID uint64) (ClaimReceipt, error) {
	key := TicketKey{Owner: owner, PositionID: positionID}
	pos, exists := v.Positions[key]
	if !exists {
		return ClaimReceipt{}, ErrTicketNotFound
	}
	if pos.Claimed {
		return ClaimReceipt{}, ErrAlreadyClaimed
	}
	rcpt, err := v.ComputePayout(pos)
	if err != nil {
		return ClaimReceipt{}, err
	}
	pos.Claimed = true
	v.TotalClaimed += rcpt.PayoutE6
	return rcpt, nil
}

func mulDivU64(a, b, denom uint64) uint64 {
	if denom == 0 || a == 0 || b == 0 {
		return 0
	}
	res := new(big.Int).Mul(new(big.Int).SetUint64(a), new(big.Int).SetUint64(b))
	res.Quo(res, new(big.Int).SetUint64(denom))
	return res.Uint64()
}

func mulDivCeilU64(a, b, denom uint64) uint64 {
	if denom == 0 || a == 0 || b == 0 {
		return 0
	}
	num := new(big.Int).Mul(new(big.Int).SetUint64(a), new(big.Int).SetUint64(b))
	d := new(big.Int).SetUint64(denom)
	q, r := new(big.Int).QuoRem(num, d, new(big.Int))
	if r.Sign() > 0 {
		q.Add(q, big.NewInt(1))
	}
	return q.Uint64()
}
