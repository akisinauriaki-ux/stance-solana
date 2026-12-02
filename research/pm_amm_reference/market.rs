use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Market {
    /// Authority that can resolve this market
    pub authority: Pubkey,
    /// Mint for the YES outcome token
    pub yes_mint: Pubkey,
    /// Mint for the NO outcome token
    pub no_mint: Pubkey,
    /// Collateral token mint (e.g. USDC)
    pub collateral_mint: Pubkey,
    /// Unix timestamp when the market can be resolved
    pub resolution_time: i64,
    /// Whether the market has been resolved
    pub resolved: bool,
    /// The winning outcome: true = YES wins, false = NO wins
    pub winning_outcome: bool,
    /// Whether winning_outcome has been set
    pub outcome_set: bool,
    /// Unique identifier / nonce for this market
    pub market_id: u64,
    /// Market title / question (max 128 bytes)
    #[max_len(128)]
    pub title: String,
    /// PDA bump
    pub bump: u8,
}

impl Market {
    pub fn is_resolved(&self) -> bool {
        self.resolved
    }

    pub fn is_expired(&self, current_time: i64) -> bool {
        current_time >= self.resolution_time
    }
}
