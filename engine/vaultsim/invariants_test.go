package vaultsim

import (
	"fmt"
	"math/rand"
	"testing"

	"stance-engine/pricing"
)

// Test10000RunConservationAndMultiTicketInvariants stress-tests 10,000 randomized markets with:
//   - Multi-wallet, multi-ticket (position_id) allocations
//   - Mixed Offense (YES), Defense (NO), Dual Stance (1-deposit YES+NO reuse), and Counterparty sides
//   - Heterogeneous leverages (1x, 2x, 3x, 5x) and dust deposits down to 1 micro-USDC
//   - Pre-news disarming and GICOT rejection checks
//   - Extreme post-event price jumps (-99% crash to +500% gap)
//
// Proves:
//   1. Exact micro-USDC conservation: TotalClaimed <= TotalDeposited (ZERO bad debt on every run)
//   2. Vault dust bounded tightly: (TotalDeposited - TotalClaimed) <= 2 * numTickets
//   3. O(1) risk pools exactly match summed ticket risk stakes
//   4. 100% automatic refund for every dead-branch ticket
//   5. Zero pre-news liquidation across 10,000 randomized fake rumor crashes
func Test10000RunConservationAndMultiTicketInvariants(t *testing.T) {
	t.Parallel()
	const numRuns = 10_000
	rng := rand.New(rand.NewSource(20261208))

	var maxVaultDust uint64
	var totalTicketsProcessed uint64
	var totalDeadRefundsVerified uint64

	for run := 0; run < numRuns; run++ {
		tickets, deadRefunds, dust := runSingleConservationTrial(t, rng, run)
		totalTicketsProcessed += tickets
		totalDeadRefundsVerified += deadRefunds
		if dust > maxVaultDust {
			maxVaultDust = dust
		}
	}

	t.Logf("10,000-RUN INVARIANT PROOF PASSED: runs=%d tickets=%d dead_refunds=%d max_dust=%d micro-USDC bad_debt=$0.000000",
		numRuns, totalTicketsProcessed, totalDeadRefundsVerified, maxVaultDust)
}

func runSingleConservationTrial(t *testing.T, rng *rand.Rand, run int) (uint64, uint64, uint64) {
	t.Helper()
	leverages := []uint16{10_000, 20_000, 30_000, 50_000}
	spotE6 := uint64(20_000_000) + uint64(rng.Int63n(500_000_000)) // $20..$520
	probE6 := pricing.MinProbE6 + uint64(rng.Int63n(int64(pricing.MaxProbE6-pricing.MinProbE6)))

	v, err := NewVault(
		fmt.Sprintf("mkt-%d", run), "Synthetic Stress Catalyst", "PmMarketMock", "PmPoolMock",
		1_000, 2_000, 3_000, spotE6, probE6,
	)
	if err != nil {
		t.Fatalf("run %d: NewVault failed: %v", run, err)
	}

	numWallets := 2 + rng.Intn(5)
	numTickets := 4 + rng.Intn(15)
	nextPosID := make(map[string]uint64, numWallets)
	for k := 0; k < numTickets; k++ {
		owner := fmt.Sprintf("wallet-%d", rng.Intn(numWallets))
		pid := nextPosID[owner]
		nextPosID[owner] = pid + 1

		dep := uint64(10_000_000) + uint64(rng.Int63n(5_000_000_000))
		if rng.Intn(10) == 0 {
			dep = uint64(1 + rng.Intn(100))
		}
		mode := rng.Intn(3)
		req := ArmRequest{
			Owner: owner, PositionID: pid, DepositE6: dep,
			YesArmed: mode == 0 || mode == 2, YesIsLong: rng.Intn(2) == 0,
			YesTier: uint8(rng.Intn(3)), YesLeverageBps: leverages[rng.Intn(len(leverages))],
			NoArmed: mode == 1 || mode == 2, NoIsShort: rng.Intn(2) == 0,
			NoTier: uint8(rng.Intn(3)), NoLeverageBps: leverages[rng.Intn(len(leverages))],
		}
		if _, err := v.ArmStance(500, req); err != nil {
			t.Fatalf("run %d ticket %d: ArmStance failed: %v", run, k, err)
		}
	}

	for key := range v.Positions {
		if rng.Intn(3) == 0 {
			refunded, err := v.DisarmStance(900, key.Owner, key.PositionID)
			if err != nil || refunded == 0 {
				t.Fatalf("run %d: DisarmStance failed: err=%v refunded=%d", run, err, refunded)
			}
		}
		break
	}

	verifyPoolAndGicotInvariants(t, rng, v, run)

	winYes := rng.Intn(2) == 0
	if err := v.SyncResolution(2_000, true, true, winYes); err != nil {
		t.Fatalf("run %d: SyncResolution failed: %v", run, err)
	}
	settlePrice := randomSettlementPrice(rng, spotE6)
	if err := v.SettleMarket(3_000, settlePrice); err != nil {
		t.Fatalf("run %d: SettleMarket failed: %v", run, err)
	}

	return verifyClaimsAndConservation(t, v, run, winYes)
}

func verifyPoolAndGicotInvariants(t *testing.T, rng *rand.Rand, v *Vault, run int) {
	t.Helper()
	for tier := uint8(0); tier < 3; tier++ {
		yl, ys := v.BranchRiskTotals(true, tier)
		if yl != v.YesLongRisk[tier] || ys != v.YesShortRisk[tier] {
			t.Fatalf("run %d tier %d: YES O(1) risk mismatch (%d,%d) vs (%d,%d)", run, tier, v.YesLongRisk[tier], v.YesShortRisk[tier], yl, ys)
		}
		nl, ns := v.BranchRiskTotals(false, tier)
		if nl != v.NoLongRisk[tier] || ns != v.NoShortRisk[tier] {
			t.Fatalf("run %d tier %d: NO O(1) risk mismatch (%d,%d) vs (%d,%d)", run, tier, v.NoLongRisk[tier], v.NoShortRisk[tier], nl, ns)
		}
	}
	if _, err := v.ArmStance(1_000, ArmRequest{
		Owner: "sniper", PositionID: 0, DepositE6: 1_000_000,
		YesArmed: true, YesIsLong: true, YesTier: 1, YesLeverageBps: 50_000,
	}); err != ErrGicotPassed {
		t.Fatalf("run %d: expected ErrGicotPassed at GICOT, got %v", run, err)
	}
	rumorDropBps := uint64(1_200 + rng.Intn(6_300))
	cmp, err := pricing.SimulatePreNewsRumorCrash(500_000_000, 50_000, 400, rumorDropBps)
	if err != nil || cmp.StanceLiquidated || cmp.StanceLossE6 != 0 {
		t.Fatalf("run %d: Stance pre-news invariance broken: %+v err=%v", run, cmp, err)
	}
}

func randomSettlementPrice(rng *rand.Rand, spotE6 uint64) uint64 {
	switch rng.Intn(5) {
	case 0:
		return maxU64(1, spotE6/100)
	case 1:
		return spotE6 * 6
	default:
		multBps := uint64(2_500 + rng.Intn(25_000))
		return maxU64(1, (spotE6*multBps)/10_000)
	}
}

func verifyClaimsAndConservation(t *testing.T, v *Vault, run int, winYes bool) (uint64, uint64, uint64) {
	t.Helper()
	var processed, deadRefunds uint64
	activeTickets := uint64(len(v.Positions))
	for key, pos := range v.Positions {
		rcpt, err := v.ClaimPayout(key.Owner, key.PositionID)
		if err != nil {
			t.Fatalf("run %d: ClaimPayout failed: %v", run, err)
		}
		processed++
		if _, err := v.ClaimPayout(key.Owner, key.PositionID); err != ErrAlreadyClaimed {
			t.Fatalf("run %d: expected ErrAlreadyClaimed on second claim, got %v", run, err)
		}
		isDead := (winYes && !pos.YesArmed) || (!winYes && !pos.NoArmed)
		if isDead {
			if !rcpt.FullDeadBranchBack || rcpt.PayoutE6 != pos.DepositE6 || rcpt.SignedPnLE6 != 0 {
				t.Fatalf("run %d: dead-branch refund broken: pos=%+v rcpt=%+v", run, pos, rcpt)
			}
			deadRefunds++
		}
		if rcpt.PayoutE6 > pos.DepositE6*2 {
			t.Fatalf("run %d: payout %d exceeded 2x deposit %d", run, rcpt.PayoutE6, pos.DepositE6)
		}
	}
	if v.TotalClaimed > v.TotalDeposited {
		t.Fatalf("run %d: INSOLVENCY! claimed=%d > deposited=%d", run, v.TotalClaimed, v.TotalDeposited)
	}
	dust := v.TotalDeposited - v.TotalClaimed
	if dust > 2*activeTickets {
		t.Fatalf("run %d: excessive rounding dust %d for %d tickets", run, dust, activeTickets)
	}
	return processed, deadRefunds, dust
}

func TestUserConcreteDefenseExample150Vs1000(t *testing.T) {
	// Reproduces user's exact scenario:
	// SOL = $185, p(YES) = 60%, Defense user locks $150 (5x Short), Whale locks $1,000 (5x Long) on NO.
	v, err := NewVault("sol-etf", "SOL Spot ETF Approved?", "PmM", "PmP", 1000, 2000, 3000, 185_000_000, 600_000)
	if err != nil {
		t.Fatalf("NewVault failed: %v", err)
	}
	// User: $150 Defense (NO Short, Fair tier=1, 5x).
	_, err = v.ArmStance(500, ArmRequest{
		Owner: "user", PositionID: 0, DepositE6: 150_000_000,
		NoArmed: true, NoIsShort: true, NoTier: 1, NoLeverageBps: 50_000,
	})
	if err != nil {
		t.Fatalf("arm user: %v", err)
	}
	// Whale: $1,000 Dip-Buyer (NO Long, Fair tier=1, 5x).
	_, err = v.ArmStance(500, ArmRequest{
		Owner: "whale", PositionID: 0, DepositE6: 1_000_000_000,
		NoArmed: true, NoIsShort: false, NoTier: 1, NoLeverageBps: 50_000,
	})
	if err != nil {
		t.Fatalf("arm whale: %v", err)
	}

	// ETF Rejected (NO wins) and SOL crashes 20% below F_NO -> full +100% transfer on matched $150!
	if err := v.SyncResolution(2000, true, true, false); err != nil {
		t.Fatalf("sync: %v", err)
	}
	crashPrice := (v.NoStrikesE6[1] * 80) / 100 // -20% below F_NO -> 5x * 20% = 100% payout!
	if err := v.SettleMarket(3000, crashPrice); err != nil {
		t.Fatalf("settle: %v", err)
	}

	userRcpt, err := v.ClaimPayout("user", 0)
	if err != nil {
		t.Fatalf("user claim: %v", err)
	}
	whaleRcpt, err := v.ClaimPayout("whale", 0)
	if err != nil {
		t.Fatalf("whale claim: %v", err)
	}

	// User gets $150 deposit + $150 profit = $300.00!
	// Whale had $150 matched (lost -$150) + $850 unmatched safely refunded = $850.00!
	if userRcpt.PayoutE6 != 300_000_000 {
		t.Fatalf("expected user payout $300.00, got %d", userRcpt.PayoutE6)
	}
	if whaleRcpt.PayoutE6 != 850_000_000 {
		t.Fatalf("expected whale payout $850.00, got %d", whaleRcpt.PayoutE6)
	}
	if v.TotalClaimed != v.TotalDeposited {
		t.Fatalf("expected exact conservation 1150==1150, got claimed=%d deposited=%d", v.TotalClaimed, v.TotalDeposited)
	}
}

func TestMultiVaultBankrollIsolation(t *testing.T) {
	// Proves a trader can spread $1,000 across 2 isolated event vaults ($600 ETF + $400 FOMC)
	// AND open multiple tickets inside the same vault with strict per-vault solvency.
	vETF, err := NewVault("sol-etf", "SOL ETF?", "Pm1", "Pool1", 100, 200, 300, 185_000_000, 640_000)
	if err != nil {
		t.Fatal(err)
	}
	vFOMC, err := NewVault("fomc-cut", "FOMC 25bps Cut?", "Pm2", "Pool2", 100, 200, 300, 185_000_000, 520_000)
	if err != nil {
		t.Fatal(err)
	}

	// Alice splits $600 inside ETF into Ticket #0 ($400 Dual Fair) + Ticket #1 ($200 Offense Aggressive),
	// plus puts $400 into FOMC Vault Ticket #0 (Defense Safe).
	if _, err := vETF.ArmStance(50, ArmRequest{
		Owner: "alice", PositionID: 0, DepositE6: 400_000_000,
		YesArmed: true, YesIsLong: true, YesTier: 1, YesLeverageBps: 50_000,
		NoArmed: true, NoIsShort: true, NoTier: 1, NoLeverageBps: 50_000,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := vETF.ArmStance(50, ArmRequest{
		Owner: "alice", PositionID: 1, DepositE6: 200_000_000,
		YesArmed: true, YesIsLong: true, YesTier: 2, YesLeverageBps: 30_000,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := vFOMC.ArmStance(50, ArmRequest{
		Owner: "alice", PositionID: 0, DepositE6: 400_000_000,
		NoArmed: true, NoIsShort: true, NoTier: 0, NoLeverageBps: 20_000,
	}); err != nil {
		t.Fatal(err)
	}

	if vETF.TotalDeposited != 600_000_000 || vFOMC.TotalDeposited != 400_000_000 {
		t.Fatalf("unexpected isolated vault totals: etf=%d fomc=%d", vETF.TotalDeposited, vFOMC.TotalDeposited)
	}
	if len(vETF.Positions) != 2 || len(vFOMC.Positions) != 1 {
		t.Fatalf("unexpected multi-ticket counts")
	}
}

func maxU64(a, b uint64) uint64 {
	if a > b {
		return a
	}
	return b
}
