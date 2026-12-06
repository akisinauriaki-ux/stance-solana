use anchor_lang::prelude::*;
use crate::errors::StanceError;
use crate::state::{MarketPhase, StanceMarket, StancePosition};

pub const BPS_SCALE: u128 = 10_000;
pub const MICRO_SCALE: u128 = 1_000_000;
pub const MIN_LEV_BPS: u16 = 10_000; // 1.0x
pub const MAX_LEV_BPS: u16 = 50_000; // 5.0x

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PayoutBreakdown {
    pub payout_u64: u64,
    pub matched_collateral_u64: u64,
    pub unmatched_refund_u64: u64,
    pub is_dead_refund: bool,
}

/// Checked floor(a * b / denom) in u128 for vault outflows ([web3:solidity_oz_v5_ref-p5-016]).
pub fn mul_div_floor(a: u64, b: u64, denom: u64) -> Result<u64> {
    if denom == 0 || a == 0 || b == 0 { return Ok(0); }
    let q = (a as u128).checked_mul(b as u128)
        .and_then(|n| n.checked_div(denom as u128))
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    u64::try_from(q).map_err(|_| error!(StanceError::MathOverflow))
}

/// Checked ceil(a * b / denom) in u128 for loser debits ([web3:uniswap_v3_v4_hooks-p1-005]).
pub fn mul_div_ceil(a: u64, b: u64, denom: u64) -> Result<u64> {
    if denom == 0 || a == 0 || b == 0 { return Ok(0); }
    let d = denom as u128;
    let q = (a as u128).checked_mul(b as u128)
        .and_then(|n| n.checked_add(d - 1))
        .and_then(|n| n.checked_div(d))
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    u64::try_from(q).map_err(|_| error!(StanceError::MathOverflow))
}

/// Converts deposit + leverage (1x..5x) into 5x-normalized active risk units + untouched buffer.
pub fn active_risk_stake(deposit_u64: u64, leverage_bps: u16) -> Result<(u64, u64)> {
    require!((MIN_LEV_BPS..=MAX_LEV_BPS).contains(&leverage_bps), StanceError::InvalidLeverage);
    let risk = mul_div_floor(deposit_u64, leverage_bps as u64, MAX_LEV_BPS as u64)?;
    let buf = deposit_u64.checked_sub(risk).ok_or_else(|| error!(StanceError::MathOverflow))?;
    Ok((risk, buf))
}

/// Computes clamped pool transfer ratio tau in [0, 1_000_000] at MaxLev (5x) using checked u128.
pub fn compute_tau_e6(settlement_e6: u64, strike_e6: u64) -> Result<(bool, u64)> {
    require!(strike_e6 > 0, StanceError::InvalidStrike);
    require!(settlement_e6 > 0, StanceError::InvalidSettlementPrice);
    let long_wins = settlement_e6 >= strike_e6;
    let num = (settlement_e6.abs_diff(strike_e6) as u128)
        .checked_mul(MAX_LEV_BPS as u128)
        .and_then(|v| v.checked_mul(MICRO_SCALE))
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    let den = (strike_e6 as u128).checked_mul(BPS_SCALE)
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    let tau = num.checked_div(den).ok_or_else(|| error!(StanceError::MathOverflow))?;
    Ok((long_wins, tau.min(MICRO_SCALE) as u64))
}

fn refund_only(deposit_u64: u64, is_dead_refund: bool) -> PayoutBreakdown {
    PayoutBreakdown { payout_u64: deposit_u64, matched_collateral_u64: 0, unmatched_refund_u64: deposit_u64, is_dead_refund }
}

/// Exact conserved payout matching Go `engine/vaultsim/vault.go:ComputePayout` bit-for-bit.
/// In `MarketPhase::ExpiredRefund` (emergency timeout escape hatch), refunds 100% principal.
pub fn compute_ticket_payout(market: &StanceMarket, pos: &StancePosition) -> Result<PayoutBreakdown> {
    if market.phase == MarketPhase::ExpiredRefund {
        return Ok(refund_only(pos.deposit_u64, true));
    }
    require!(market.phase == MarketPhase::Settled, StanceError::InvalidPhase);
    let (is_yes, is_long, tier, lev_bps) = if market.winning_yes {
        if !pos.yes_armed { return Ok(refund_only(pos.deposit_u64, true)); }
        (true, pos.yes_is_long, pos.yes_tier as usize, pos.yes_leverage_bps)
    } else {
        if !pos.no_armed { return Ok(refund_only(pos.deposit_u64, true)); }
        (false, !pos.no_is_short, pos.no_tier as usize, pos.no_leverage_bps)
    };
    require!(tier < 3, StanceError::InvalidTier);
    let (strike_e6, long_risk, short_risk) = if is_yes {
        (market.yes_strikes_e6[tier], market.yes_long_risk[tier], market.yes_short_risk[tier])
    } else {
        (market.no_strikes_e6[tier], market.no_long_risk[tier], market.no_short_risk[tier])
    };
    let matched_pool = long_risk.min(short_risk);
    let my_side = if is_long { long_risk } else { short_risk };
    if my_side == 0 || matched_pool == 0 { return Ok(refund_only(pos.deposit_u64, false)); }
    let (risk_stake, reserve_buf) = active_risk_stake(pos.deposit_u64, lev_bps)?;
    let (long_wins, tau_e6) = compute_tau_e6(market.settlement_price_e6, strike_e6)?;
    let user_wins = (long_wins && is_long) || (!long_wins && !is_long);
    if user_wins {
        let matched = mul_div_floor(risk_stake, matched_pool, my_side)?;
        let unmatched = risk_stake.checked_sub(matched).ok_or_else(|| error!(StanceError::MathOverflow))?;
        let safe = reserve_buf.checked_add(unmatched).ok_or_else(|| error!(StanceError::MathOverflow))?;
        let gain = mul_div_floor(matched, tau_e6, MICRO_SCALE as u64)?;
        let payout_u64 = safe.checked_add(matched).and_then(|v| v.checked_add(gain)).ok_or_else(|| error!(StanceError::MathOverflow))?;
        return Ok(PayoutBreakdown { payout_u64, matched_collateral_u64: matched, unmatched_refund_u64: safe, is_dead_refund: false });
    }
    let matched = mul_div_ceil(risk_stake, matched_pool, my_side)?.min(risk_stake);
    let unmatched = risk_stake.checked_sub(matched).ok_or_else(|| error!(StanceError::MathOverflow))?;
    let safe = reserve_buf.checked_add(unmatched).ok_or_else(|| error!(StanceError::MathOverflow))?;
    let loss = mul_div_ceil(matched, tau_e6, MICRO_SCALE as u64)?.min(matched);
    let net_matched = matched.checked_sub(loss).ok_or_else(|| error!(StanceError::MathOverflow))?;
    let payout_u64 = safe.checked_add(net_matched).ok_or_else(|| error!(StanceError::MathOverflow))?;
    Ok(PayoutBreakdown { payout_u64, matched_collateral_u64: matched, unmatched_refund_u64: safe, is_dead_refund: false })
}
