use anchor_lang::prelude::*;

/// Commitment Vault — collects YES/NO commitments for 24h,
/// then auto-launches a pm-AMM market at price = yes_total / (yes_total + no_total).
#[account]
#[derive(InitSpace)]
pub struct Vault {
    /// Creator of the vault — becomes the market authority at launch
    pub authority: Pubkey,
    /// Collateral token mint (e.g. USDG)
    pub collateral_mint: Pubkey,
    /// Token account holding committed USDG (owned by vault PDA)
    pub collateral_vault: Pubkey,
    /// When commitment phase ends (unix timestamp)
    pub commit_end_time: i64,
    /// When the market will expire and be resolvable (unix timestamp)
    pub resolution_time: i64,
    /// Total USDG committed to YES
    pub yes_total: u64,
    /// Total USDG committed to NO
    pub no_total: u64,
    /// Whether launch_market() has been called successfully
    pub launched: bool,
    /// Vault's unique id (used as seed)
    pub vault_id: u64,
    /// Market title / question
    #[max_len(128)]
    pub title: String,
    /// Total outcome tokens owed to committers (computed at launch, paid via claim)
    pub total_yes_tokens_owed: u64,
    pub total_no_tokens_owed: u64,
    /// PDA bump
    pub bump: u8,
}

impl Vault {
    pub fn is_commit_phase(&self, now: i64) -> bool {
        !self.launched && now < self.commit_end_time
    }
    pub fn can_launch(&self, now: i64) -> bool {
        !self.launched && now >= self.commit_end_time
            && self.yes_total > 0 && self.no_total > 0
            && self.yes_total + self.no_total >= MIN_TOTAL_COMMIT
    }
    pub fn is_refundable(&self, now: i64) -> bool {
        !self.launched && now >= self.commit_end_time
            && !(self.yes_total > 0 && self.no_total > 0
                && self.yes_total + self.no_total >= MIN_TOTAL_COMMIT)
    }
}

/// Per-user commitment record. One per (vault, user) pair.
#[account]
#[derive(InitSpace)]
pub struct CommitterPosition {
    pub vault: Pubkey,
    pub user: Pubkey,
    /// USDG amount committed to YES side
    pub yes_amount: u64,
    /// USDG amount committed to NO side
    pub no_amount: u64,
    /// Whether the user has claimed their outcome tokens post-launch
    pub claimed: bool,
    /// Whether the user has refunded their commitment (if vault didn't launch)
    pub refunded: bool,
    pub bump: u8,
}

/// Minimum commit per user (1 USDG = 1_000_000 raw at 6 decimals)
pub const MIN_COMMIT: u64 = 1_000_000;
/// Minimum total vault commitment for launch (10 USDG)
pub const MIN_TOTAL_COMMIT: u64 = 10_000_000;
/// Min commit duration (1 minute — for testing)
pub const MIN_COMMIT_DURATION_SECONDS: i64 = 60;
/// Max commit duration (7 days)
pub const MAX_COMMIT_DURATION_SECONDS: i64 = 7 * 24 * 60 * 60;
/// Hardcoded LP fee (100 bps = 1%)
pub const VAULT_LP_FEE_BPS: u16 = 100;
