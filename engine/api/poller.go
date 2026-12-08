package api

import (
	"context"
	"crypto/rand"
	"log/slog"
	"math/big"
	"sync"
	"time"

	"stance-engine/pmamm"
	"stance-engine/pricing"
)

const (
	StanceProgramID = "7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5"
	PmAmmProgramID  = pmamm.ProgramID
)

// MarketTarget binds a tracked Stance vault ID to a live Devnet EwanSpark/pmAMM Market+Pool pair.
type MarketTarget struct {
	ID            string `json:"id"`
	Symbol        string `json:"symbol"`
	AssetPair     string `json:"assetPair"`
	PmAmmMarket   string `json:"pmAmmMarket"`
	PmAmmPool     string `json:"pmAmmPool"`
	StanceMarket  string `json:"stanceMarket,omitempty"`
	DefaultSpotE6 uint64 `json:"defaultSpotE6"`
	DefaultProbE6 uint64 `json:"defaultProbE6"`
}

// MarketFeed is the live or cached market view served to the Stance cockpit.
type MarketFeed struct {
	ID                 string               `json:"id"`
	Symbol             string               `json:"symbol"`
	AssetPair          string               `json:"assetPair"`
	PmAmmMarket        string               `json:"pmAmmMarket"`
	PmAmmPool          string               `json:"pmAmmPool"`
	StanceMarket       string               `json:"stanceMarket,omitempty"`
	Title              string               `json:"title"`
	ResolutionTime     int64                `json:"resolutionTime"`
	Resolved           bool                 `json:"resolved"`
	WinningOutcome     bool                 `json:"winningOutcome"`
	YesReserveRaw      uint64               `json:"yesReserveRaw"`
	NoReserveRaw       uint64               `json:"noReserveRaw"`
	EffectiveLiquidity float64              `json:"effectiveLiquidity"`
	ProbYesE6          uint64               `json:"probYesE6"`
	SpotE6             uint64               `json:"spotE6"`
	Tiers              [3]pricing.TierQuote `json:"tiers"`
	LiveFromRPC        bool                 `json:"liveFromRpc"`
}

// Snapshot is an immutable-on-read cache payload returned by GET /api/v1/snapshot.
type Snapshot struct {
	StanceProgramID   string       `json:"stanceProgramId"`
	PmAmmProgramID    string       `json:"pmAmmProgramId"`
	Slot              uint64       `json:"slot"`
	SolUsdE6          uint64       `json:"solUsdE6"`
	BtcUsdE6          uint64       `json:"btcUsdE6"`
	SolPythPublishTs  int64        `json:"solPythPublishTs"`
	BtcPythPublishTs  int64        `json:"btcPythPublishTs"`
	Markets           []MarketFeed `json:"markets"`
	Stale             bool         `json:"stale"`
	CircuitOpen       bool         `json:"circuitOpen"`
	ConsecutiveErrors int          `json:"consecutiveErrors"`
	LastError         string       `json:"lastError,omitempty"`
	UpdatedAtUnix     int64        `json:"updatedAtUnix"`
}

// Fetcher abstracts live Devnet RPC calls so tests never depend on external network availability.
type Fetcher interface {
	FetchSlot(ctx context.Context) (uint64, error)
	FetchPythPriceV2(ctx context.Context, accountPubkey string) (*pmamm.PythPrice, error)
	FetchLiveSnapshot(ctx context.Context, marketPubkey, poolPubkey string) (*pmamm.LiveSnapshot, error)
}

// DefaultTargets returns verified live Solana Devnet EwanSpark/pmAMM markets.
func DefaultTargets() []MarketTarget {
	return []MarketTarget{
		{
			ID:            "fomc-holds",
			Symbol:        "FOMC",
			AssetPair:     "SOL-USD",
			PmAmmMarket:   "F1o6PWKLFvite4DuaCUfWY34iKmL6vJQpNu4JoxDJygS",
			PmAmmPool:     "4MZbPVZCg4Lqw9MdaVrKudNmDGj5UYBcVgz5mTxir6ut",
			StanceMarket:  "AijAsj7EbEpwrPoY3WfNMpo1wVH4mMgCrGd6jw26QdMP",
			DefaultSpotE6: 62_700_000,
			DefaultProbE6: 620_000,
		},
		{
			ID:            "us-cpi",
			Symbol:        "US CPI",
			AssetPair:     "BTC-USD",
			PmAmmMarket:   "9SfdmFVnXT6yQCqu2qMkw7Hi2LH6ozgnnMnXTHHtXjML",
			PmAmmPool:     "C5PpXkWyP8bpRXdfCZcVfPa99Mm14EtkBMymUyvniwG4",
			StanceMarket:  "6gTcMaPzf37UzkeQNe3Jrn1uNNzy6UWCwR7prYU5H1EJ",
			DefaultSpotE6: 48_400_000_000,
			DefaultProbE6: 450_000,
		},
	}
}

// Poller periodically refreshes Solana Devnet pm-AMM & Pyth state on a single background goroutine
// with exponential backoff, jitter, and a circuit breaker ([microservices_patterns-p2-013],
// [microservices_patterns-p2-015], [learning_go_2nd_edition-p5-034]).
type Poller struct {
	fetcher         Fetcher
	targets         []MarketTarget
	interval        time.Duration
	maxBackoff      time.Duration
	circuitMaxFails int
	circuitCooldown time.Duration
	now             func() time.Time
	logger          *slog.Logger

	mu                sync.RWMutex
	snap              Snapshot
	lastSuccess       time.Time
	consecutiveErrors int
	circuitOpenUntil  time.Time
}

// NewPoller constructs a Poller seeded with safe fallback defaults so cold-start reads
// never panic or crash downstream clients ([site_reliability_engineering_how_google_runs_production_systems-p4-019]).
func NewPoller(fetcher Fetcher, targets []MarketTarget, interval time.Duration, nowFn func() time.Time) *Poller {
	if len(targets) == 0 {
		targets = DefaultTargets()
	}
	if interval <= 0 {
		interval = 15 * time.Second
	}
	if nowFn == nil {
		nowFn = time.Now
	}

	logger := slog.Default()
	seeded := make([]MarketFeed, 0, len(targets))
	for _, t := range targets {
		tiers, err := pricing.ComputeThreeTierStrikes(t.DefaultSpotE6, t.DefaultProbE6, pricing.DefaultTierMoveE6)
		if err != nil {
			logger.Warn("failed to compute seed strikes for market target", "market_id", t.ID, "error", err)
		}
		seeded = append(seeded, MarketFeed{
			ID:           t.ID,
			Symbol:       t.Symbol,
			AssetPair:    t.AssetPair,
			PmAmmMarket:  t.PmAmmMarket,
			PmAmmPool:    t.PmAmmPool,
			StanceMarket: t.StanceMarket,
			Title:        t.Symbol + " (Devnet pm-AMM)",
			ProbYesE6:    t.DefaultProbE6,
			SpotE6:       t.DefaultSpotE6,
			Tiers:        tiers,
			LiveFromRPC:  false,
		})
	}

	return &Poller{
		fetcher:         fetcher,
		targets:         append([]MarketTarget(nil), targets...),
		interval:        interval,
		maxBackoff:      2 * time.Minute,
		circuitMaxFails: 3,
		circuitCooldown: 30 * time.Second,
		now:             nowFn,
		logger:          logger,
		snap: Snapshot{
			StanceProgramID: StanceProgramID,
			PmAmmProgramID:  PmAmmProgramID,
			SolUsdE6:        62_700_000,
			BtcUsdE6:        48_400_000_000,
			Markets:         seeded,
			Stale:           true,
			UpdatedAtUnix:   nowFn().Unix(),
		},
	}
}

// Snapshot returns a race-safe deep copy of the latest cached Devnet snapshot.
func (p *Poller) Snapshot() Snapshot {
	p.mu.RLock()
	defer p.mu.RUnlock()

	cp := p.snap
	cp.Markets = append([]MarketFeed(nil), p.snap.Markets...)
	now := p.now()
	cp.CircuitOpen = now.Before(p.circuitOpenUntil)
	cp.ConsecutiveErrors = p.consecutiveErrors
	if p.lastSuccess.IsZero() || now.Sub(p.lastSuccess) > 3*p.interval {
		cp.Stale = true
	}
	return cp
}

// PollOnce performs a single Devnet refresh without holding any mutex across network I/O.
func (p *Poller) PollOnce(ctx context.Context) error {
	now := p.now()
	p.mu.RLock()
	openUntil := p.circuitOpenUntil
	prev := p.snap
	prevMarkets := append([]MarketFeed(nil), p.snap.Markets...)
	p.mu.RUnlock()

	if now.Before(openUntil) {
		return nil
	}

	pollCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	slot, slotErr := p.fetcher.FetchSlot(pollCtx)
	solPyth, solErr := p.fetcher.FetchPythPriceV2(pollCtx, pmamm.PythSolUsdAccount)
	btcPyth, btcErr := p.fetcher.FetchPythPriceV2(pollCtx, pmamm.PythBtcUsdAccount)

	next := prev
	next.Markets = prevMarkets

	anySuccess := false
	var firstErr error
	recordErr := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}

	if slotErr == nil && slot > 0 {
		next.Slot = slot
		anySuccess = true
	} else {
		recordErr(slotErr)
	}
	if solErr == nil && solPyth != nil && solPyth.PriceE6 > 0 {
		next.SolUsdE6 = solPyth.PriceE6
		next.SolPythPublishTs = solPyth.PublishTime
		anySuccess = true
	} else {
		recordErr(solErr)
	}
	if btcErr == nil && btcPyth != nil && btcPyth.PriceE6 > 0 {
		next.BtcUsdE6 = btcPyth.PriceE6
		next.BtcPythPublishTs = btcPyth.PublishTime
		anySuccess = true
	} else {
		recordErr(btcErr)
	}

	targetOK, targetErr := p.refreshTargets(pollCtx, &next)
	anySuccess = anySuccess || targetOK
	recordErr(targetErr)

	return p.commitPollResult(next, anySuccess, firstErr)
}

func (p *Poller) refreshTargets(ctx context.Context, next *Snapshot) (bool, error) {
	anySuccess := false
	var firstErr error
	for i, t := range p.targets {
		spot := targetSpot(next, t)
		live, err := p.fetcher.FetchLiveSnapshot(ctx, t.PmAmmMarket, t.PmAmmPool)
		if err == nil && live != nil {
			anySuccess = true
			prob := live.ProbYesE6
			if prob == 0 {
				prob = t.DefaultProbE6
			}
			tiers, strikeErr := pricing.ComputeThreeTierStrikes(spot, prob, pricing.DefaultTierMoveE6)
			if strikeErr != nil {
				p.logger.Warn("failed to compute live strikes", "market_id", t.ID, "spot_e6", spot, "prob_yes_e6", prob, "error", strikeErr)
				if firstErr == nil {
					firstErr = strikeErr
				}
				if i < len(next.Markets) {
					tiers = next.Markets[i].Tiers
				}
			}
			next.Markets[i] = MarketFeed{
				ID:                 t.ID,
				Symbol:             t.Symbol,
				AssetPair:          t.AssetPair,
				PmAmmMarket:        t.PmAmmMarket,
				PmAmmPool:          t.PmAmmPool,
				StanceMarket:       t.StanceMarket,
				Title:              live.Title,
				ResolutionTime:     live.ResolutionTime,
				Resolved:           live.Resolved,
				WinningOutcome:     live.WinningOutcome,
				YesReserveRaw:      live.YesReserveRaw,
				NoReserveRaw:       live.NoReserveRaw,
				EffectiveLiquidity: live.EffectiveLiquidity,
				ProbYesE6:          prob,
				SpotE6:             spot,
				Tiers:              tiers,
				LiveFromRPC:        true,
			}
			continue
		}
		if err != nil && firstErr == nil {
			firstErr = err
		}
		if i < len(next.Markets) {
			prob := next.Markets[i].ProbYesE6
			if prob == 0 {
				prob = t.DefaultProbE6
			}
			tiers, strikeErr := pricing.ComputeThreeTierStrikes(spot, prob, pricing.DefaultTierMoveE6)
			if strikeErr != nil {
				p.logger.Warn("failed to compute fallback strikes", "market_id", t.ID, "spot_e6", spot, "prob_yes_e6", prob, "error", strikeErr)
				if firstErr == nil {
					firstErr = strikeErr
				}
			} else {
				next.Markets[i].Tiers = tiers
			}
			next.Markets[i].SpotE6 = spot
		}
	}
	return anySuccess, firstErr
}

func targetSpot(next *Snapshot, t MarketTarget) uint64 {
	spot := next.SolUsdE6
	if t.AssetPair == "BTC-USD" {
		spot = next.BtcUsdE6
	}
	if spot == 0 {
		return t.DefaultSpotE6
	}
	return spot
}

func (p *Poller) commitPollResult(next Snapshot, anySuccess bool, firstErr error) error {
	finishedAt := p.now()
	p.mu.Lock()
	defer p.mu.Unlock()

	if anySuccess {
		next.Stale = false
		next.LastError = ""
		if firstErr != nil {
			next.LastError = firstErr.Error()
		}
		next.UpdatedAtUnix = finishedAt.Unix()
		p.snap = next
		p.lastSuccess = finishedAt
		p.consecutiveErrors = 0
		p.circuitOpenUntil = time.Time{}
		return nil
	}

	p.consecutiveErrors++
	if firstErr != nil {
		p.snap.LastError = firstErr.Error()
	}
	p.snap.Stale = true
	if p.consecutiveErrors >= p.circuitMaxFails {
		p.circuitOpenUntil = finishedAt.Add(p.circuitCooldown)
	}
	return firstErr
}

func cryptoJitter(span int64) time.Duration {
	if span <= 0 {
		return 0
	}
	n, err := rand.Int(rand.Reader, big.NewInt(span))
	if err != nil {
		return 0
	}
	return time.Duration(n.Int64())
}

// Start launches the single tracked background refresh loop with exponential backoff + jitter.
// It exits deterministically when ctx is cancelled ([efficient_go-p6-021], [official_go_specs_and_style_guides-p3-001]).
func (p *Poller) Start(ctx context.Context, wg *sync.WaitGroup) {
	wg.Add(1)
	go p.runLoop(ctx, wg)
}

func (p *Poller) runLoop(ctx context.Context, wg *sync.WaitGroup) {
	defer wg.Done()
	backoff := p.interval
	for {
		err := p.PollOnce(ctx)
		if err == nil {
			backoff = p.interval
		} else {
			backoff *= 2
			if backoff > p.maxBackoff {
				backoff = p.maxBackoff
			}
		}
		// Bounded cryptographic jitter (+/- 15%) to avoid synchronized retry storms.
		wait := backoff + cryptoJitter(int64(backoff)/7)

		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}
