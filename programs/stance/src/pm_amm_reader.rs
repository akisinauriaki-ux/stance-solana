use anchor_lang::prelude::*;
use crate::errors::StanceError;

/// Canonical EwanSpark/pmAMM program ID pinned as immutable constant ([web3:noir_sp1_zk_security-p5-011]).
pub const PM_AMM_PROGRAM_ID: Pubkey = pubkey!("EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV");
/// First 8 bytes of sha256("account:Market") and sha256("account:Pool").
pub const PM_AMM_MARKET_DISC: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
pub const PM_AMM_POOL_DISC: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];
pub const MIN_PM_AMM_MARKET_LEN: usize = 160;
pub const MIN_PM_AMM_POOL_LEN: usize = 228;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PmAmmMarketHeader {
    pub authority: Pubkey,
    pub collateral_mint: Pubkey,
    pub resolution_time: i64,
    pub resolved: bool,
    pub winning_outcome: bool,
    pub outcome_set: bool,
    pub market_id: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PmAmmPoolHeader {
    pub market: Pubkey,
    pub yes_reserve: Pubkey,
    pub no_reserve: Pubkey,
    pub is_dynamic: bool,
    pub total_collateral: u64,
    pub fee_bps: u16,
}

fn parse_bool(b: u8) -> Result<bool> {
    match b { 0 => Ok(false), 1 => Ok(true), _ => err!(StanceError::InvalidPmAmmData) }
}

fn read_byte(data: &[u8], idx: usize) -> Result<u8> {
    data.get(idx)
        .copied()
        .ok_or_else(|| error!(StanceError::InvalidPmAmmData))
}

fn read_arr<const N: usize>(data: &[u8], start: usize) -> Result<[u8; N]> {
    let end = start
        .checked_add(N)
        .ok_or_else(|| error!(StanceError::InvalidPmAmmData))?;
    data.get(start..end)
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| error!(StanceError::InvalidPmAmmData))
}

/// Zero-CPI Borsh decoder for EwanSpark/pmAMM `Market` account bytes.
pub fn parse_pm_amm_market_bytes(data: &[u8]) -> Result<PmAmmMarketHeader> {
    require!(data.len() >= MIN_PM_AMM_MARKET_LEN, StanceError::InvalidPmAmmData);
    require!(
        data.get(0..8) == Some(PM_AMM_MARKET_DISC.as_slice()),
        StanceError::InvalidPmAmmDiscriminator
    );
    let title_len = usize::try_from(u32::from_le_bytes(read_arr::<4>(data, 155)?))
        .map_err(|_| error!(StanceError::InvalidPmAmmData))?;
    let needed = 159usize.checked_add(title_len).and_then(|n| n.checked_add(1))
        .ok_or_else(|| error!(StanceError::InvalidPmAmmData))?;
    require!(needed <= data.len(), StanceError::InvalidPmAmmData);
    Ok(PmAmmMarketHeader {
        authority: Pubkey::new_from_array(read_arr::<32>(data, 8)?),
        collateral_mint: Pubkey::new_from_array(read_arr::<32>(data, 104)?),
        resolution_time: i64::from_le_bytes(read_arr::<8>(data, 136)?),
        resolved: parse_bool(read_byte(data, 144)?)?,
        winning_outcome: parse_bool(read_byte(data, 145)?)?,
        outcome_set: parse_bool(read_byte(data, 146)?)?,
        market_id: u64::from_le_bytes(read_arr::<8>(data, 147)?),
    })
}

/// Verifies canonical EwanSpark/pmAMM program ownership and decodes `Market`.
pub fn verify_and_read_pm_amm_market(info: &AccountInfo) -> Result<PmAmmMarketHeader> {
    require_keys_eq!(*info.owner, PM_AMM_PROGRAM_ID, StanceError::InvalidPmAmmOwner);
    parse_pm_amm_market_bytes(&info.try_borrow_data()?)
}

/// Zero-CPI Borsh decoder for EwanSpark/pmAMM `Pool` bound strictly to `expected_market`
/// ([web3:noir_sp1_zk_security-p5-012]).
pub fn parse_pm_amm_pool_bytes(data: &[u8], expected_market: &Pubkey) -> Result<PmAmmPoolHeader> {
    require!(data.len() >= MIN_PM_AMM_POOL_LEN, StanceError::InvalidPmAmmData);
    require!(
        data.get(0..8) == Some(PM_AMM_POOL_DISC.as_slice()),
        StanceError::InvalidPmAmmDiscriminator
    );
    let market = Pubkey::new_from_array(read_arr::<32>(data, 8)?);
    require_keys_eq!(market, *expected_market, StanceError::InvalidPmAmmData);
    Ok(PmAmmPoolHeader {
        market,
        yes_reserve: Pubkey::new_from_array(read_arr::<32>(data, 40)?),
        no_reserve: Pubkey::new_from_array(read_arr::<32>(data, 72)?),
        is_dynamic: parse_bool(read_byte(data, 216)?)?,
        total_collateral: u64::from_le_bytes(read_arr::<8>(data, 217)?),
        fee_bps: u16::from_le_bytes(read_arr::<2>(data, 225)?),
    })
}

/// Verifies canonical EwanSpark/pmAMM ownership and decodes `Pool` bound to `expected_market`.
pub fn verify_and_read_pm_amm_pool(info: &AccountInfo, expected_market: &Pubkey) -> Result<PmAmmPoolHeader> {
    require_keys_eq!(*info.owner, PM_AMM_PROGRAM_ID, StanceError::InvalidPmAmmOwner);
    parse_pm_amm_pool_bytes(&info.try_borrow_data()?, expected_market)
}
