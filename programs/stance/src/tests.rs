use anchor_lang::prelude::*;

use crate::math::{active_risk_stake, compute_ticket_payout, MAX_LEV_BPS};
use crate::pm_amm_reader::{
    parse_pm_amm_market_bytes, parse_pm_amm_pool_bytes, PM_AMM_MARKET_DISC, PM_AMM_POOL_DISC,
};
use crate::state::{MarketPhase, StanceMarket, StancePosition};

fn blank_market() -> StanceMarket {
    StanceMarket {
        authority: Pubkey::new_unique(),
        pm_amm_market: Pubkey::new_unique(),
        pm_amm_pool: Pubkey::new_unique(),
        collateral_mint: Pubkey::new_unique(),
        vault: Pubkey::new_unique(),
        pyth_feed_id: [0xef; 32],
        gicot_ts: 1_000,
        resolution_ts: 2_000,
        settlement_ts: 3_000,
        expiry_grace_sec: 86_400,
        spot_anchor_e6: 185_000_000,
        yes_strikes_e6: [192_400_000, 196_100_000, 201_280_000],
        no_strikes_e6: [173_900_000, 168_350_000, 160_580_000],
        phase: MarketPhase::Open,
        winning_yes: false,
        settlement_price_e6: 0,
        settlement_publish_ts: 0,
        yes_long_pool: [0; 3],
        yes_short_pool: [0; 3],
        no_short_pool: [0; 3],
        no_long_pool: [0; 3],
        yes_long_risk: [0; 3],
        yes_short_risk: [0; 3],
        no_short_risk: [0; 3],
        no_long_risk: [0; 3],
        total_vault_deposited: 0,
        total_vault_claimed: 0,
        bump: 255,
        vault_bump: 254,
    }
}

fn arm_into(m: &mut StanceMarket, pos: &StancePosition) {
    if pos.yes_armed {
        let (risk, _) = active_risk_stake(pos.deposit_u64, pos.yes_leverage_bps).unwrap();
        let t = pos.yes_tier as usize;
        if pos.yes_is_long {
            m.yes_long_pool[t] += pos.deposit_u64;
            m.yes_long_risk[t] += risk;
        } else {
            m.yes_short_pool[t] += pos.deposit_u64;
            m.yes_short_risk[t] += risk;
        }
    }
    if pos.no_armed {
        let (risk, _) = active_risk_stake(pos.deposit_u64, pos.no_leverage_bps).unwrap();
        let t = pos.no_tier as usize;
        if pos.no_is_short {
            m.no_short_pool[t] += pos.deposit_u64;
            m.no_short_risk[t] += risk;
        } else {
            m.no_long_pool[t] += pos.deposit_u64;
            m.no_long_risk[t] += risk;
        }
    }
    m.total_vault_deposited += pos.deposit_u64;
}

/// Exact bit-for-bit parity test with Go `TestUserConcreteDefenseExample150Vs1000`.
#[test]
fn test_defense_150_vs_1000_exact_conservation() {
    let mut m = blank_market();
    let user = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 0,
        deposit_u64: 150_000_000,
        yes_armed: false,
        yes_is_long: false,
        yes_tier: 0,
        yes_leverage_bps: MAX_LEV_BPS,
        no_armed: true,
        no_is_short: true,
        no_tier: 1,
        no_leverage_bps: MAX_LEV_BPS,
        claimed: false,
        bump: 255,
    };
    let whale = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 0,
        deposit_u64: 1_000_000_000,
        yes_armed: false,
        yes_is_long: false,
        yes_tier: 0,
        yes_leverage_bps: MAX_LEV_BPS,
        no_armed: true,
        no_is_short: false,
        no_tier: 1,
        no_leverage_bps: MAX_LEV_BPS,
        claimed: false,
        bump: 255,
    };
    arm_into(&mut m, &user);
    arm_into(&mut m, &whale);

    m.winning_yes = false;
    m.settlement_price_e6 = (m.no_strikes_e6[1] * 80) / 100; // -20% below F_NO => 5x * 20% = +100%
    m.phase = MarketPhase::Settled;

    let user_out = compute_ticket_payout(&m, &user).unwrap();
    let whale_out = compute_ticket_payout(&m, &whale).unwrap();
    assert_eq!(user_out.payout_u64, 300_000_000);
    assert_eq!(whale_out.payout_u64, 850_000_000);
    assert_eq!(user_out.payout_u64 + whale_out.payout_u64, m.total_vault_deposited);
}

#[test]
fn test_dual_branch_reuse_and_dead_branch_refund() {
    let mut m = blank_market();
    let dual = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 0,
        deposit_u64: 500_000_000,
        yes_armed: true,
        yes_is_long: true,
        yes_tier: 1,
        yes_leverage_bps: MAX_LEV_BPS,
        no_armed: true,
        no_is_short: true,
        no_tier: 1,
        no_leverage_bps: MAX_LEV_BPS,
        claimed: false,
        bump: 255,
    };
    let defense_only = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 1,
        deposit_u64: 250_000_000,
        yes_armed: false,
        yes_is_long: false,
        yes_tier: 0,
        yes_leverage_bps: MAX_LEV_BPS,
        no_armed: true,
        no_is_short: true,
        no_tier: 1,
        no_leverage_bps: MAX_LEV_BPS,
        claimed: false,
        bump: 255,
    };
    let yes_short = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 2,
        deposit_u64: 500_000_000,
        yes_armed: true,
        yes_is_long: false,
        yes_tier: 1,
        yes_leverage_bps: MAX_LEV_BPS,
        no_armed: false,
        no_is_short: false,
        no_tier: 0,
        no_leverage_bps: MAX_LEV_BPS,
        claimed: false,
        bump: 255,
    };
    arm_into(&mut m, &dual);
    arm_into(&mut m, &defense_only);
    arm_into(&mut m, &yes_short);

    // Resolve YES with +10% move above YES Fair strike (5x => +50% transfer = $250).
    m.winning_yes = true;
    m.settlement_price_e6 = (m.yes_strikes_e6[1] * 110) / 100;
    m.phase = MarketPhase::Settled;

    let dual_out = compute_ticket_payout(&m, &dual).unwrap();
    let dead_out = compute_ticket_payout(&m, &defense_only).unwrap();
    let short_out = compute_ticket_payout(&m, &yes_short).unwrap();

    assert_eq!(dual_out.payout_u64, 750_000_000);
    assert_eq!(short_out.payout_u64, 250_000_000);
    assert!(dead_out.is_dead_refund);
    assert_eq!(dead_out.payout_u64, 250_000_000);
    assert_eq!(
        dual_out.payout_u64 + dead_out.payout_u64 + short_out.payout_u64,
        m.total_vault_deposited
    );
}

#[test]
fn test_pm_amm_borsh_decoder_accepts_valid_and_rejects_forged() {
    let mut m_buf = vec![0u8; 180];
    m_buf[0..8].copy_from_slice(&PM_AMM_MARKET_DISC);
    m_buf[136..144].copy_from_slice(&1_796_800_000i64.to_le_bytes());
    m_buf[144] = 1; // resolved
    m_buf[145] = 1; // winning_outcome = YES
    m_buf[146] = 1; // outcome_set
    m_buf[147..155].copy_from_slice(&42u64.to_le_bytes());
    let title = b"SOL ETF?";
    m_buf[155..159].copy_from_slice(&(title.len() as u32).to_le_bytes());
    m_buf[159..159 + title.len()].copy_from_slice(title);
    m_buf[159 + title.len()] = 253;

    let hdr = parse_pm_amm_market_bytes(&m_buf).unwrap();
    assert_eq!(hdr.resolution_time, 1_796_800_000);
    assert!(hdr.resolved && hdr.winning_outcome && hdr.outcome_set);
    assert_eq!(hdr.market_id, 42);

    // Corrupted discriminator must fail.
    let mut bad_disc = m_buf.clone();
    bad_disc[0] ^= 0xFF;
    assert!(parse_pm_amm_market_bytes(&bad_disc).is_err());

    // Invalid boolean byte (> 1) must fail.
    let mut bad_bool = m_buf.clone();
    bad_bool[144] = 2;
    assert!(parse_pm_amm_market_bytes(&bad_bool).is_err());

    // Valid Pool bound to expected market key.
    let mkt_key = Pubkey::new_unique();
    let mut p_buf = vec![0u8; 228];
    p_buf[0..8].copy_from_slice(&PM_AMM_POOL_DISC);
    p_buf[8..40].copy_from_slice(mkt_key.as_ref());
    p_buf[216] = 1; // dynamic
    p_buf[217..225].copy_from_slice(&5_000_000_000u64.to_le_bytes());
    p_buf[225..227].copy_from_slice(&30u16.to_le_bytes());
    let pool = parse_pm_amm_pool_bytes(&p_buf, &mkt_key).unwrap();
    assert_eq!(pool.market, mkt_key);
    assert!(pool.is_dynamic);
    assert_eq!(pool.fee_bps, 30);

    // Mismatched market key must fail ([web3:noir_sp1_zk_security-p5-012]).
    assert!(parse_pm_amm_pool_bytes(&p_buf, &Pubkey::new_unique()).is_err());
}

/// Deterministic 2,500-run adversarial conservation fuzz proof inside Rust (xorshift64*)
/// proving zero bad debt across dust deposits, heterogeneous leverages, Dual Stance reuse,
/// and extreme -99% / +500% settlement gaps.
#[test]
fn test_2500_run_rust_conservation_zero_bad_debt() {
    let mut seed: u64 = 0x2026_1208_C0DE_5AFE;
    let mut next_u64 = || -> u64 {
        seed ^= seed >> 12;
        seed ^= seed << 25;
        seed ^= seed >> 27;
        seed.wrapping_mul(0x2545_F491_4F6C_DD1D)
    };
    let levs: [u16; 4] = [10_000, 20_000, 30_000, 50_000];
    let mut max_dust: u64 = 0;

    for _run in 0..2_500 {
        let mut m = blank_market();
        let n_tickets = 4 + (next_u64() % 14) as usize;
        let mut positions = Vec::with_capacity(n_tickets);

        for pid in 0..n_tickets {
            let dep = if next_u64() % 10 == 0 {
                1 + (next_u64() % 100) // tiny dust
            } else {
                1_000_000 + (next_u64() % 5_000_000_000)
            };
            let mode = next_u64() % 3;
            let pos = StancePosition {
                market: Pubkey::default(),
                owner: Pubkey::new_unique(),
                position_id: pid as u64,
                deposit_u64: dep,
                yes_armed: mode == 0 || mode == 2,
                yes_is_long: (next_u64() % 2) == 0,
                yes_tier: (next_u64() % 3) as u8,
                yes_leverage_bps: levs[(next_u64() % 4) as usize],
                no_armed: mode == 1 || mode == 2,
                no_is_short: (next_u64() % 2) == 0,
                no_tier: (next_u64() % 3) as u8,
                no_leverage_bps: levs[(next_u64() % 4) as usize],
                claimed: false,
                bump: 255,
            };
            arm_into(&mut m, &pos);
            positions.push(pos);
        }

        m.winning_yes = (next_u64() % 2) == 0;
        m.settlement_price_e6 = match next_u64() % 5 {
            0 => 1_850_000,       // -99% crash
            1 => 1_110_000_000,   // +500% gap
            _ => 45_000_000 + (next_u64() % 450_000_000),
        };
        m.phase = MarketPhase::Settled;

        let mut total_out: u64 = 0;
        for pos in &positions {
            let out = compute_ticket_payout(&m, pos).unwrap();
            let is_dead = (m.winning_yes && !pos.yes_armed) || (!m.winning_yes && !pos.no_armed);
            if is_dead {
                assert!(out.is_dead_refund);
                assert_eq!(out.payout_u64, pos.deposit_u64);
            }
            assert!(out.payout_u64 <= pos.deposit_u64 * 2);
            total_out += out.payout_u64;
        }

        assert!(total_out <= m.total_vault_deposited, "INSOLVENCY!");
        let dust = m.total_vault_deposited - total_out;
        assert!(dust <= 2 * (n_tickets as u64), "dust {} too high", dust);
        max_dust = max_dust.max(dust);
    }
    assert!(max_dust <= 36);
}

#[test]
fn test_exhaustive_phase_guards_on_compute_payout() {
    let mut m = blank_market();
    let pos = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 0,
        deposit_u64: 100_000_000,
        yes_armed: true,
        yes_is_long: true,
        yes_tier: 0,
        yes_leverage_bps: MAX_LEV_BPS,
        no_armed: false,
        no_is_short: false,
        no_tier: 0,
        no_leverage_bps: MAX_LEV_BPS,
        claimed: false,
        bump: 255,
    };
    for phase in [
        MarketPhase::Open,
        MarketPhase::ActivatedYes,
        MarketPhase::ActivatedNo,
    ] {
        m.phase = phase;
        assert!(compute_ticket_payout(&m, &pos).is_err());
    }
    // Emergency timeout escape hatch unlocks exact 100% principal refund.
    m.phase = MarketPhase::ExpiredRefund;
    let refund = compute_ticket_payout(&m, &pos).unwrap();
    assert_eq!(refund.payout_u64, pos.deposit_u64);
    assert!(refund.is_dead_refund);

    m.phase = MarketPhase::Settled;
    m.winning_yes = true;
    m.settlement_price_e6 = 200_000_000;
    assert!(compute_ticket_payout(&m, &pos).is_ok());
}

#[test]
fn test_pyth_price_update_v2_verification_and_guards() {
    use crate::pyth_reader::{
        normalize_to_e6, parse_and_verify_pyth_v2, MAX_PYTH_STALENESS_SEC,
        MIN_PRICE_UPDATE_V2_FULL_LEN, PRICE_UPDATE_V2_DISC, VERIFICATION_LEVEL_FULL,
    };

    // Real Pyth SOL/USD Hermes feed ID (ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d)
    let sol_feed: [u8; 32] = [
        0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4,
        0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39,
        0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc,
        0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
    ];

    let build_buf = |vl: u8, feed: [u8; 32], price: i64, conf: u64, expo: i32, pub_ts: i64| {
        let mut buf = vec![0u8; MIN_PRICE_UPDATE_V2_FULL_LEN + 1]; // 134 bytes matching live Devnet
        buf[0..8].copy_from_slice(&PRICE_UPDATE_V2_DISC);
        buf[40] = vl;
        buf[41..73].copy_from_slice(&feed);
        buf[73..81].copy_from_slice(&price.to_le_bytes());
        buf[81..89].copy_from_slice(&conf.to_le_bytes());
        buf[89..93].copy_from_slice(&expo.to_le_bytes());
        buf[93..101].copy_from_slice(&pub_ts.to_le_bytes());
        buf[125..133].copy_from_slice(&530_197_000u64.to_le_bytes());
        buf
    };

    // Captured live Solana Devnet SOL/USD snapshot values: 6170348960 * 10^-8 = $61.703489
    let pub_ts = 1_796_583_855i64;
    let now_ts = pub_ts + 10;
    let settle_ts = pub_ts - 5;
    let max_settle_ts = settle_ts + 86_400;
    let good = build_buf(VERIFICATION_LEVEL_FULL, sol_feed, 6_170_348_960, 1_578_241, -8, pub_ts);
    let parsed = parse_and_verify_pyth_v2(
        &good, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).unwrap();
    assert_eq!(parsed.price_e6, 61_703_489);
    assert_eq!(parsed.conf_e6, 15_782);
    assert_eq!(parsed.publish_time, pub_ts);
    assert_eq!(parsed.posted_slot, 530_197_000);

    // Exact settlement window boundary acceptance: publish_time == settlement_ts and == max_settlement_ts
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, pub_ts, pub_ts, pub_ts + 300, MAX_PYTH_STALENESS_SEC,
    ).is_ok());
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, pub_ts, pub_ts - 300, pub_ts, MAX_PYTH_STALENESS_SEC,
    ).is_ok());

    // Reject Partial verification level (tag = 0)
    let partial = build_buf(0, sol_feed, 6_170_348_960, 1_578_241, -8, pub_ts);
    assert!(parse_and_verify_pyth_v2(
        &partial, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());

    // Reject wrong feed ID (e.g., substituting BTC/USD into SOL/USD market)
    let wrong_feed = [0xe6u8; 32];
    let swapped = build_buf(VERIFICATION_LEVEL_FULL, wrong_feed, 4_614_247_634_946, 1_802_365_054, -8, pub_ts);
    assert!(parse_and_verify_pyth_v2(
        &swapped, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());

    // Reject wide confidence > 200 bps (2.00%): 200.01 bps must FAIL exact cross-multiplication
    let exact_200 = build_buf(VERIFICATION_LEVEL_FULL, sol_feed, 10_000_000_000, 200_000_000, -8, pub_ts);
    assert!(parse_and_verify_pyth_v2(
        &exact_200, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_ok());
    let wide_conf = build_buf(VERIFICATION_LEVEL_FULL, sol_feed, 10_000_000_000, 200_000_001, -8, pub_ts);
    assert!(parse_and_verify_pyth_v2(
        &wide_conf, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());

    // Reject stale price (> 120s old), future clock skew (> +30s),
    // STRICT pre-settlement replay (even 1s before settlement_ts!),
    // AND post-window cherry-picking (even 1s after max_settlement_ts!).
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, pub_ts + 121, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, pub_ts - 31, pub_ts - 31, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, pub_ts + 1, pub_ts + 1, pub_ts + 301, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, pub_ts, pub_ts - 301, pub_ts - 1, MAX_PYTH_STALENESS_SEC,
    ).is_err());

    // Reject non-positive prices, bad discriminator, truncated buffer, unsupported exponent, inverted window
    let zero_p = build_buf(VERIFICATION_LEVEL_FULL, sol_feed, 0, 0, -8, pub_ts);
    let neg_p = build_buf(VERIFICATION_LEVEL_FULL, sol_feed, -50, 0, -8, pub_ts);
    assert!(parse_and_verify_pyth_v2(
        &zero_p, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(parse_and_verify_pyth_v2(
        &neg_p, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    let mut bad_disc = good.clone();
    bad_disc[0] ^= 0xff;
    assert!(parse_and_verify_pyth_v2(
        &bad_disc, &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(parse_and_verify_pyth_v2(
        &good[..132], &sol_feed, now_ts, settle_ts, max_settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(parse_and_verify_pyth_v2(
        &good, &sol_feed, now_ts, settle_ts + 10, settle_ts, MAX_PYTH_STALENESS_SEC,
    ).is_err());
    assert!(normalize_to_e6(100, 1).is_err());
    assert!(normalize_to_e6(100, -19).is_err());
    assert_eq!(normalize_to_e6(18450, -2).unwrap(), 184_500_000);
}

#[test]
fn test_strike_slippage_frontrun_guard() {
    use crate::state::ArmParams;
    use crate::verify_expected_strikes;

    let m = blank_market();
    let ok_dual = ArmParams {
        deposit_u64: 100_000_000,
        yes_armed: true,
        yes_is_long: true,
        yes_tier: 1,
        yes_leverage_bps: MAX_LEV_BPS,
        expected_yes_strike_e6: m.yes_strikes_e6[1],
        no_armed: true,
        no_is_short: true,
        no_tier: 2,
        no_leverage_bps: MAX_LEV_BPS,
        expected_no_strike_e6: m.no_strikes_e6[2],
    };
    assert!(verify_expected_strikes(&m, &ok_dual).is_ok());

    // Even a 1 micro-USDC front-run change on an armed branch MUST fail.
    let mut frontrun_yes = ok_dual;
    frontrun_yes.expected_yes_strike_e6 += 1;
    assert!(verify_expected_strikes(&m, &frontrun_yes).is_err());

    let mut frontrun_no = ok_dual;
    frontrun_no.expected_no_strike_e6 -= 1;
    assert!(verify_expected_strikes(&m, &frontrun_no).is_err());

    // Unarmed branch expected strike is ignored (can be 0).
    let yes_only = ArmParams {
        no_armed: false,
        expected_no_strike_e6: 0,
        ..ok_dual
    };
    assert!(verify_expected_strikes(&m, &yes_only).is_ok());

    // Out-of-bounds tier safely returns error instead of panicking.
    let mut bad_tier = yes_only;
    bad_tier.yes_tier = 3;
    assert!(verify_expected_strikes(&m, &bad_tier).is_err());
}

#[test]
fn test_leverage_bounds_tau_clamping_and_extremes() {
    use crate::math::{compute_tau_e6, mul_div_ceil, mul_div_floor, MICRO_SCALE_U64};
    // Leverage bounds: 1x..5x valid; <1x or >5x rejected.
    assert!(active_risk_stake(100_000_000, 9_999).is_err());
    assert!(active_risk_stake(100_000_000, 50_001).is_err());
    assert_eq!(active_risk_stake(500_000_000, 20_000).unwrap(), (200_000_000, 300_000_000));
    assert_eq!(active_risk_stake(500_000_000, 50_000).unwrap(), (500_000_000, 0));

    // Zero strike or zero settlement price rejected.
    assert!(compute_tau_e6(100_000_000, 0).is_err());
    assert!(compute_tau_e6(0, 100_000_000).is_err());

    // Extreme +500% pump, -99% crash, and u64::MAX never overflow intermediate u128.
    assert_eq!(compute_tau_e6(600_000_000, 100_000_000).unwrap(), (true, MICRO_SCALE_U64));
    assert_eq!(compute_tau_e6(1_000_000, 100_000_000).unwrap(), (false, MICRO_SCALE_U64));
    assert_eq!(compute_tau_e6(u64::MAX, 1).unwrap(), (true, MICRO_SCALE_U64));
    assert_eq!(compute_tau_e6(1, u64::MAX).unwrap(), (false, MICRO_SCALE_U64));
    assert_eq!(mul_div_floor(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);
    assert_eq!(mul_div_ceil(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);

    // Exact tie (settlement == strike) => tau = 0, exact 100% principal back.
    assert_eq!(compute_tau_e6(100_000_000, 100_000_000).unwrap(), (true, 0));
    // Exact +10% at 5x -> 50% transfer (500_000).
    assert_eq!(compute_tau_e6(110_000_000, 100_000_000).unwrap(), (true, 500_000));

    // 1 micro-USDC dust deposit at 1x has risk = 0 and cleanly returns full 1 micro-USDC.
    let mut m = blank_market();
    let dust = StancePosition {
        market: Pubkey::default(),
        owner: Pubkey::new_unique(),
        position_id: 99,
        deposit_u64: 1,
        yes_armed: true,
        yes_is_long: true,
        yes_tier: 0,
        yes_leverage_bps: 10_000,
        no_armed: false,
        no_is_short: false,
        no_tier: 0,
        no_leverage_bps: 0,
        claimed: false,
        bump: 255,
    };
    let whale_short = StancePosition {
        deposit_u64: 1_000_000,
        yes_is_long: false,
        yes_leverage_bps: MAX_LEV_BPS,
        ..dust.clone()
    };
    let whale_long = StancePosition {
        deposit_u64: 1_000_000,
        yes_is_long: true,
        yes_leverage_bps: MAX_LEV_BPS,
        ..dust.clone()
    };
    arm_into(&mut m, &dust);
    arm_into(&mut m, &whale_short);
    arm_into(&mut m, &whale_long);
    m.winning_yes = true;
    m.settlement_price_e6 = m.yes_strikes_e6[0] * 2;
    m.phase = MarketPhase::Settled;
    assert_eq!(compute_ticket_payout(&m, &dust).unwrap().payout_u64, 1);
}
