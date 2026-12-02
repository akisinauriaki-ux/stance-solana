use anchor_lang::prelude::*;

pub mod constants;
pub mod errors;
pub mod instructions;
pub mod math;
pub mod state;

use instructions::*;

declare_id!("EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV");

#[program]
pub mod pm_amm {
    use super::*;

    /// Initialize the global registry (one-time setup).
    /// `initial_count` skips past markets created before the registry existed.
    pub fn initialize_registry(ctx: Context<InitializeRegistry>, initial_count: u64) -> Result<()> {
        instructions::initialize_registry::handler(ctx, initial_count)
    }

    /// Set registry count (admin only, for fixing existing state).
    pub fn set_registry_count(ctx: Context<SetRegistryCount>, new_count: u64) -> Result<()> {
        instructions::initialize_registry::set_count_handler(ctx, new_count)
    }

    /// Create a new prediction market with YES/NO outcome tokens.
    /// Market ID is auto-incremented from the registry.
    pub fn create_market(
        ctx: Context<CreateMarket>,
        resolution_time: i64,
        title: String,
    ) -> Result<()> {
        instructions::create_market::handler(ctx, resolution_time, title)
    }

    /// Initialize an AMM pool for a market with initial collateral.
    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        collateral_amount: u64,
        is_dynamic: bool,
        fee_bps: u16,
        initial_price_bps: u16,
    ) -> Result<()> {
        instructions::initialize_pool::handler(ctx, collateral_amount, is_dynamic, fee_bps, initial_price_bps)
    }

    /// Swap YES tokens for NO tokens or vice versa.
    pub fn swap(
        ctx: Context<Swap>,
        amount_in: u64,
        min_amount_out: u64,
        is_yes_to_no: bool,
    ) -> Result<()> {
        instructions::swap::handler(ctx, amount_in, min_amount_out, is_yes_to_no)
    }

    /// Add liquidity to the pool by depositing collateral.
    pub fn add_liquidity(ctx: Context<AddLiquidity>, collateral_amount: u64) -> Result<()> {
        instructions::add_liquidity::handler(ctx, collateral_amount)
    }

    /// Remove liquidity by burning LP tokens.
    pub fn remove_liquidity(ctx: Context<RemoveLiquidity>, lp_amount: u64) -> Result<()> {
        instructions::remove_liquidity::handler(ctx, lp_amount)
    }

    /// Resolve the market with the winning outcome.
    pub fn resolve_market(ctx: Context<ResolveMarket>, winning_outcome: bool) -> Result<()> {
        instructions::resolve_market::handler(ctx, winning_outcome)
    }

    /// Buy outcome tokens: deposit collateral, receive equal YES + NO.
    pub fn buy_outcome_tokens(ctx: Context<BuyOutcomeTokens>, collateral_amount: u64) -> Result<()> {
        instructions::buy_outcome_tokens::handler(ctx, collateral_amount)
    }

    /// Sell outcome tokens: burn X YES + X NO, receive X USDG (minus fee).
    pub fn sell_outcome_tokens(ctx: Context<SellOutcomeTokens>, amount: u64) -> Result<()> {
        instructions::sell_outcome_tokens::handler(ctx, amount)
    }

    /// Redeem winning tokens for collateral after market resolution.
    pub fn redeem(ctx: Context<Redeem>) -> Result<()> {
        instructions::redeem::handler(ctx)
    }

    // ========================= COMMITMENT VAULT =========================

    /// Create a vault that collects YES/NO commitments for a configurable duration,
    /// then auto-launches a pm-AMM market at fair odds.
    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        vault_id: u64,
        resolution_time: i64,
        title: String,
        commit_duration_seconds: i64,
    ) -> Result<()> {
        instructions::initialize_vault::handler(ctx, vault_id, resolution_time, title, commit_duration_seconds)
    }

    /// Commit USDG to the YES side of the vault.
    pub fn commit_yes(ctx: Context<Commit>, amount: u64) -> Result<()> {
        instructions::commit::commit_yes_handler(ctx, amount)
    }

    /// Commit USDG to the NO side of the vault.
    pub fn commit_no(ctx: Context<Commit>, amount: u64) -> Result<()> {
        instructions::commit::commit_no_handler(ctx, amount)
    }

    /// Launch the market from a completed vault (anyone can call after 24h if launchable).
    pub fn launch_vault_market(ctx: Context<LaunchVaultMarket>) -> Result<()> {
        instructions::launch_vault_market::handler(ctx)
    }

    /// Claim your share (YES/NO/LP tokens at fair odds) after the vault launched.
    pub fn claim_committer(ctx: Context<ClaimCommitter>) -> Result<()> {
        instructions::claim_committer::handler(ctx)
    }

    /// Refund your USDG if the vault expired without launching.
    pub fn refund_commit(ctx: Context<RefundCommit>) -> Result<()> {
        instructions::refund_commit::handler(ctx)
    }
}
