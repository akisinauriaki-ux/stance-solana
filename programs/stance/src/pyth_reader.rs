use anchor_lang::prelude::*;
use crate::errors::StanceError;

/// Canonical Pyth Solana Receiver program ID (Mainnet & Devnet).
/// Verified on Solana Devnet accounts `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` (SOL/USD)
/// and `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` (BTC/USD).
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// First 8 bytes of sha256("account:PriceUpdateV2").
pub const PRICE_UPDATE_V2_DISC: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// Minimum byte length for a `VerificationLevel::Full` `PriceUpdateV2` account:
/// 8 (disc) + 32 (write_authority) + 1 (VerificationLevel::Full = 1)
/// + 32 (feed_id) + 8 (price) + 8 (conf) + 4 (exponent) + 8 (publish_time)
/// + 8 (prev_publish_time) + 8 (ema_price) + 8 (ema_conf) + 8 (posted_slot) = 133.
pub const MIN_PRICE_UPDATE_V2_FULL_LEN: usize = 133;

/// Pyth VerificationLevel::Full discriminant (rejects Partial unverified signatures).
pub const VERIFICATION_LEVEL_FULL: u8 = 1;

/// Maximum Pyth confidence ratio allowed at settlement: 200 bps (2.00%)
/// ([web3:modern_defi_mev_lvr-p6-012]).
pub const MAX_PYTH_CONF_RATIO_BPS: u128 = 200;

/// Default maximum Pyth price staleness relative to Clock / settlement_ts (120 seconds).
pub const MAX_PYTH_STALENESS_SEC: i64 = 120;

/// Tolerance for minor validator clock drift ahead of publish_time (30 seconds).
pub const MAX_PYTH_FUTURE_SKEW_SEC: i64 = 30;

/// Micro-USD target exponent (10^-6).
pub const TARGET_EXPO: i32 = -6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VerifiedPythPrice {
    pub feed_id: [u8; 32],
    pub price_e6: u64,
    pub conf_e6: u64,
    pub publish_time: i64,
    pub posted_slot: u64,
}

fn read_arr<const N: usize>(data: &[u8], start: usize) -> Result<[u8; N]> {
    data.get(start..start + N)
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| error!(StanceError::InvalidPythData))
}

/// Normalizes signed Pyth `price * 10^expo` (with `-18 <= expo <= 0`) into micro-USDC (`10^6`)
/// using checked `u128` arithmetic ([web3:modern_defi_mev_lvr-p6-011]).
pub fn normalize_to_e6(raw: u64, expo: i32) -> Result<u64> {
    require!((-18..=0).contains(&expo), StanceError::InvalidPythData);
    let val = raw as u128;
    let scaled = if expo == TARGET_EXPO {
        val
    } else if expo < TARGET_EXPO {
        let shift = (TARGET_EXPO - expo) as u32;
        let div = 10u128.checked_pow(shift).ok_or_else(|| error!(StanceError::MathOverflow))?;
        val.checked_div(div).ok_or_else(|| error!(StanceError::MathOverflow))?
    } else {
        let shift = (expo - TARGET_EXPO) as u32;
        let mul = 10u128.checked_pow(shift).ok_or_else(|| error!(StanceError::MathOverflow))?;
        val.checked_mul(mul).ok_or_else(|| error!(StanceError::MathOverflow))?
    };
    u64::try_from(scaled).map_err(|_| error!(StanceError::MathOverflow))
}

/// Pure zero-dependency Borsh parser & validator for Pyth `PriceUpdateV2` bytes.
/// Enforces:
/// 1. 8-byte Anchor discriminator for `PriceUpdateV2`.
/// 2. `VerificationLevel::Full` (tag == 1) — rejects partial guardian signatures.
/// 3. Exact `feed_id == expected_feed_id`.
/// 4. Strictly positive price and supported exponent `[-18, 0]`.
/// 5. Confidence interval bound: `conf * 10_000 / price <= MAX_PYTH_CONF_RATIO_BPS` (200 bps).
/// 6. Freshness relative to both `now_ts` and `min_valid_ts` (prevents stale/pre-event replay).
pub fn parse_and_verify_pyth_v2(
    data: &[u8],
    expected_feed_id: &[u8; 32],
    now_ts: i64,
    settlement_ts: i64,
    max_staleness_sec: i64,
) -> Result<VerifiedPythPrice> {
    require!(data.len() >= MIN_PRICE_UPDATE_V2_FULL_LEN, StanceError::InvalidPythData);
    require!(data[0..8] == PRICE_UPDATE_V2_DISC, StanceError::InvalidPythDiscriminator);
    require!(data[40] == VERIFICATION_LEVEL_FULL, StanceError::PythNotFullyVerified);

    let feed_id = read_arr::<32>(data, 41)?;
    require!(feed_id == *expected_feed_id, StanceError::PythFeedMismatch);

    let price_i64 = i64::from_le_bytes(read_arr::<8>(data, 73)?);
    require!(price_i64 > 0, StanceError::InvalidSettlementPrice);
    let price_u64 = price_i64 as u64;

    let conf_u64 = u64::from_le_bytes(read_arr::<8>(data, 81)?);
    let expo = i32::from_le_bytes(read_arr::<4>(data, 89)?);
    let publish_time = i64::from_le_bytes(read_arr::<8>(data, 93)?);
    let posted_slot = u64::from_le_bytes(read_arr::<8>(data, 125)?);

    // Exact cross-multiplied confidence ratio gate (zero rounding ambiguity):
    // conf / price <= MAX_PYTH_CONF_RATIO_BPS / 10_000  <=>  conf * 10_000 <= price * 200
    // ([web3:modern_defi_mev_lvr-p6-012]).
    let lhs = (conf_u64 as u128)
        .checked_mul(10_000)
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    let rhs = (price_u64 as u128)
        .checked_mul(MAX_PYTH_CONF_RATIO_BPS)
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    require!(lhs <= rhs, StanceError::PythConfidenceTooWide);

    // Freshness & post-event binding checks.
    require!(max_staleness_sec > 0, StanceError::InvalidPythData);
    let max_future = now_ts.checked_add(MAX_PYTH_FUTURE_SKEW_SEC)
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    require!(publish_time <= max_future, StanceError::PythPriceStale);

    let age = now_ts.saturating_sub(publish_time);
    require!(age <= max_staleness_sec, StanceError::PythPriceStale);

    let min_settlement_pub = settlement_ts.saturating_sub(max_staleness_sec);
    require!(publish_time >= min_settlement_pub, StanceError::PythPriceStale);

    let price_e6 = normalize_to_e6(price_u64, expo)?;
    require!(price_e6 > 0, StanceError::InvalidSettlementPrice);
    let conf_e6 = normalize_to_e6(conf_u64, expo)?;

    Ok(VerifiedPythPrice {
        feed_id,
        price_e6,
        conf_e6,
        publish_time,
        posted_slot,
    })
}

/// Verifies canonical Pyth Receiver program ownership and decodes a live `PriceUpdateV2` account.
pub fn verify_and_read_pyth_v2(
    info: &AccountInfo,
    expected_feed_id: &[u8; 32],
    now_ts: i64,
    settlement_ts: i64,
) -> Result<VerifiedPythPrice> {
    require_keys_eq!(*info.owner, PYTH_RECEIVER_PROGRAM_ID, StanceError::InvalidPythOwner);
    parse_and_verify_pyth_v2(
        &info.try_borrow_data()?,
        expected_feed_id,
        now_ts,
        settlement_ts,
        MAX_PYTH_STALENESS_SEC,
    )
}
