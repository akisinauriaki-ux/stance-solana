use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Pool {
    /// The market this pool belongs to
    pub market: Pubkey,
    /// Token account holding YES tokens in the pool
    pub yes_reserve: Pubkey,
    /// Token account holding NO tokens in the pool
    pub no_reserve: Pubkey,
    /// Token account holding collateral in the pool
    pub collateral_reserve: Pubkey,
    /// LP token mint
    pub lp_mint: Pubkey,
    /// Current liquidity parameter L (scaled by SCALE)
    pub liquidity_param: u128,
    /// Initial liquidity L₀ for dynamic variant (scaled by SCALE)
    pub initial_liquidity: u128,
    /// Market creation timestamp (for dynamic variant time calculation)
    pub creation_time: i64,
    /// Market maturity timestamp T
    pub maturity_time: i64,
    /// Whether this pool uses the dynamic variant (L_t = L₀√(T−t))
    pub is_dynamic: bool,
    /// Total collateral deposited
    pub total_collateral: u64,
    /// Fee in basis points (0-1000)
    pub fee_bps: u16,
    /// PDA bump
    pub bump: u8,
}

impl Pool {
    /// Get effective liquidity at time t.
    /// Static: returns liquidity_param
    /// Dynamic: returns L₀ * sqrt((T - t) / (T - t₀))
    pub fn effective_liquidity(&self, current_time: i64) -> u128 {
        if !self.is_dynamic {
            return self.liquidity_param;
        }

        let total_duration = self.maturity_time - self.creation_time;
        let remaining = self.maturity_time - current_time;

        if remaining <= 0 || total_duration <= 0 {
            return 0;
        }

        // Use the invariant module for this calculation
        crate::math::invariant::dynamic_liquidity(
            self.initial_liquidity,
            remaining as u64,
            total_duration as u64,
        )
        .unwrap_or(0)
    }
}
