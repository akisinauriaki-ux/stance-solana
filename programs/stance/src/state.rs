use anchor_lang::prelude::*;

pub const MARKET_SEED: &[u8] = b"stance_market";
pub const VAULT_SEED: &[u8] = b"stance_vault";
pub const POSITION_SEED: &[u8] = b"stance_pos";

/// Allowed emergency refund grace window after `settlement_ts` (5 min .. 30 days).
pub const MIN_EXPIRY_GRACE_SEC: i64 = 300;
pub const MAX_EXPIRY_GRACE_SEC: i64 = 30 * 86_400;

/// Monotonic market transition system ([sa:wayne_logic_for_programmers:patterns:39]):
///   Open -> ActivatedYes | ActivatedNo -> Settled
///   Open | ActivatedYes | ActivatedNo  -> ExpiredRefund (permissionless escape hatch after grace)
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum MarketPhase {
    Open,
    ActivatedYes,
    ActivatedNo,
    Settled,
    ExpiredRefund,
}

#[account]
#[derive(InitSpace)]
pub struct StanceMarket {
    pub authority: Pubkey,
    pub pm_amm_market: Pubkey,
    pub pm_amm_pool: Pubkey,
    pub collateral_mint: Pubkey,
    pub vault: Pubkey,
    /// Canonical 32-byte Pyth Hermes price feed ID enforced at permissionless `settle_market`.
    pub pyth_feed_id: [u8; 32],
    pub gicot_ts: i64,
    pub resolution_ts: i64,
    pub settlement_ts: i64,
    /// Seconds after `settlement_ts` before anyone can trigger `expire_market` (100% refund).
    pub expiry_grace_sec: i64,
    pub spot_anchor_e6: u64,
    pub yes_strikes_e6: [u64; 3],
    pub no_strikes_e6: [u64; 3],
    pub phase: MarketPhase,
    pub winning_yes: bool,
    pub settlement_price_e6: u64,
    pub settlement_publish_ts: i64,
    /// Per-tier raw committed collateral (micro-USDC).
    pub yes_long_pool: [u64; 3],
    pub yes_short_pool: [u64; 3],
    pub no_short_pool: [u64; 3],
    pub no_long_pool: [u64; 3],
    /// Per-tier O(1) risk-equivalent pools (5x-normalized micro-USDC), immune to raw vault donations
    /// ([web3:atlas:atlas-exploit_invariants-s02]).
    pub yes_long_risk: [u64; 3],
    pub yes_short_risk: [u64; 3],
    pub no_short_risk: [u64; 3],
    pub no_long_risk: [u64; 3],
    pub total_vault_deposited: u64,
    pub total_vault_claimed: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct StancePosition {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub position_id: u64,
    pub deposit_u64: u64,
    pub yes_armed: bool,
    pub yes_is_long: bool,
    pub yes_tier: u8,
    pub yes_leverage_bps: u16,
    pub no_armed: bool,
    pub no_is_short: bool,
    pub no_tier: u8,
    pub no_leverage_bps: u16,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct ArmParams {
    pub deposit_u64: u64,
    pub yes_armed: bool,
    pub yes_is_long: bool,
    pub yes_tier: u8,
    pub yes_leverage_bps: u16,
    /// Exact YES tier strike expected by depositor (0 ignored when `!yes_armed`);
    /// blocks same-slot `update_strikes` front-running on the first depositor.
    pub expected_yes_strike_e6: u64,
    pub no_armed: bool,
    pub no_is_short: bool,
    pub no_tier: u8,
    pub no_leverage_bps: u16,
    /// Exact NO tier strike expected by depositor (0 ignored when `!no_armed`);
    /// blocks same-slot `update_strikes` front-running on the first depositor.
    pub expected_no_strike_e6: u64,
}

impl StancePosition {
    pub fn as_arm_params(&self) -> ArmParams {
        ArmParams {
            deposit_u64: self.deposit_u64,
            yes_armed: self.yes_armed,
            yes_is_long: self.yes_is_long,
            yes_tier: self.yes_tier,
            yes_leverage_bps: self.yes_leverage_bps,
            expected_yes_strike_e6: 0,
            no_armed: self.no_armed,
            no_is_short: self.no_is_short,
            no_tier: self.no_tier,
            no_leverage_bps: self.no_leverage_bps,
            expected_no_strike_e6: 0,
        }
    }
}
