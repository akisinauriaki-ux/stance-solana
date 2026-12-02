use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Registry {
    /// Authority that initialized the registry
    pub authority: Pubkey,
    /// Number of markets created (auto-incremented)
    pub market_count: u64,
    /// PDA bump
    pub bump: u8,
}
