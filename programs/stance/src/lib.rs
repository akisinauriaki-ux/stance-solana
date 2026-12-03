#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

pub mod errors;
pub mod math;
pub mod pm_amm_reader;
pub mod state;

#[cfg(test)]
mod tests;

use errors::StanceError;
use math::{active_risk_stake, compute_ticket_payout, MAX_LEV_BPS, MIN_LEV_BPS};
use pm_amm_reader::{verify_and_read_pm_amm_market, verify_and_read_pm_amm_pool};
use state::{ArmParams, MarketPhase, StanceMarket, StancePosition, MARKET_SEED, POSITION_SEED, VAULT_SEED};

declare_id!("7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5");

fn validate_strikes(spot: u64, yes_s: &[u64; 3], no_s: &[u64; 3]) -> Result<()> {
    require!(spot > 0, StanceError::InvalidStrike);
    for s in yes_s.iter().chain(no_s.iter()) { require!(*s > 0, StanceError::InvalidStrike); }
    Ok(())
}

fn validate_branch_params(p: &ArmParams) -> Result<()> {
    require!(p.deposit_u64 > 0, StanceError::InvalidDeposit);
    require!(p.yes_armed || p.no_armed, StanceError::NoBranchArmed);
    if p.yes_armed {
        require!(p.yes_tier < 3, StanceError::InvalidTier);
        require!((MIN_LEV_BPS..=MAX_LEV_BPS).contains(&p.yes_leverage_bps), StanceError::InvalidLeverage);
    }
    if p.no_armed {
        require!(p.no_tier < 3, StanceError::InvalidTier);
        require!((MIN_LEV_BPS..=MAX_LEV_BPS).contains(&p.no_leverage_bps), StanceError::InvalidLeverage);
    }
    Ok(())
}

fn mutate_slot(slot: &mut u64, val: u64, add: bool) -> Result<()> {
    *slot = if add { slot.checked_add(val) } else { slot.checked_sub(val) }
        .ok_or_else(|| error!(StanceError::MathOverflow))?;
    Ok(())
}

fn apply_branch_pools(m: &mut StanceMarket, p: &ArmParams, add: bool) -> Result<()> {
    if p.yes_armed {
        let (risk, _) = active_risk_stake(p.deposit_u64, p.yes_leverage_bps)?;
        let (p_arr, r_arr) = if p.yes_is_long { (&mut m.yes_long_pool, &mut m.yes_long_risk) } else { (&mut m.yes_short_pool, &mut m.yes_short_risk) };
        mutate_slot(&mut p_arr[p.yes_tier as usize], p.deposit_u64, add)?;
        mutate_slot(&mut r_arr[p.yes_tier as usize], risk, add)?;
    }
    if p.no_armed {
        let (risk, _) = active_risk_stake(p.deposit_u64, p.no_leverage_bps)?;
        let (p_arr, r_arr) = if p.no_is_short { (&mut m.no_short_pool, &mut m.no_short_risk) } else { (&mut m.no_long_pool, &mut m.no_long_risk) };
        mutate_slot(&mut p_arr[p.no_tier as usize], p.deposit_u64, add)?;
        mutate_slot(&mut r_arr[p.no_tier as usize], risk, add)?;
    }
    mutate_slot(&mut m.total_vault_deposited, p.deposit_u64, add)
}

fn vault_payout<'info>(
    token_program: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    dest: &AccountInfo<'info>,
    market_auth: &AccountInfo<'info>,
    pm_key: Pubkey,
    bump: u8,
    amount: u64,
) -> Result<()> {
    if amount == 0 { return Ok(()); }
    let seeds: &[&[u8]] = &[MARKET_SEED, pm_key.as_ref(), &[bump]];
    token::transfer(
        CpiContext::new_with_signer(token_program.clone(), Transfer {
            from: vault.clone(), to: dest.clone(), authority: market_auth.clone(),
        }, &[seeds]),
        amount,
    )
}

#[program]
pub mod stance {
    use super::*;

    /// Initializes a Stance vault bound zero-CPI to live EwanSpark/pmAMM Market + Pool.
    pub fn initialize_market(
        ctx: Context<InitializeMarket>,
        gicot_ts: i64, settlement_ts: i64, spot_anchor_e6: u64,
        yes_strikes_e6: [u64; 3], no_strikes_e6: [u64; 3],
    ) -> Result<()> {
        let pm = verify_and_read_pm_amm_market(&ctx.accounts.pm_amm_market)?;
        let pool = verify_and_read_pm_amm_pool(&ctx.accounts.pm_amm_pool, &ctx.accounts.pm_amm_market.key())?;
        require!(pool.total_collateral > 0, StanceError::InvalidPmAmmData);
        require!(!pm.resolved && !pm.outcome_set, StanceError::PmAmmAlreadyResolved);
        require!(ctx.accounts.collateral_mint.decimals == 6, StanceError::InvalidCollateralDecimals);
        let now = Clock::get()?.unix_timestamp;
        require!(now < gicot_ts && gicot_ts < pm.resolution_time && pm.resolution_time < settlement_ts, StanceError::InvalidTimestamps);
        validate_strikes(spot_anchor_e6, &yes_strikes_e6, &no_strikes_e6)?;

        let m = &mut ctx.accounts.market;
        m.authority = ctx.accounts.authority.key();
        m.pm_amm_market = ctx.accounts.pm_amm_market.key();
        m.pm_amm_pool = ctx.accounts.pm_amm_pool.key();
        m.collateral_mint = ctx.accounts.collateral_mint.key();
        m.vault = ctx.accounts.vault.key();
        m.gicot_ts = gicot_ts;
        m.resolution_ts = pm.resolution_time;
        m.settlement_ts = settlement_ts;
        m.spot_anchor_e6 = spot_anchor_e6;
        m.yes_strikes_e6 = yes_strikes_e6;
        m.no_strikes_e6 = no_strikes_e6;
        m.phase = MarketPhase::Open;
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;

        emit!(MarketInitialized { market: m.key(), pm_amm_market: m.pm_amm_market, gicot_ts, resolution_ts: m.resolution_ts, settlement_ts });
        Ok(())
    }

    /// Updates 3-tier no-arbitrage strikes while OPEN and strictly before GICOT cutoff.
    pub fn update_strikes(
        ctx: Context<UpdateStrikes>,
        spot_anchor_e6: u64, yes_strikes_e6: [u64; 3], no_strikes_e6: [u64; 3],
    ) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::Open, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp < m.gicot_ts, StanceError::GicotPassed);
        validate_strikes(spot_anchor_e6, &yes_strikes_e6, &no_strikes_e6)?;
        m.spot_anchor_e6 = spot_anchor_e6;
        m.yes_strikes_e6 = yes_strikes_e6;
        m.no_strikes_e6 = no_strikes_e6;
        Ok(())
    }

    /// Locks one USDC deposit for ticket (owner, position_id), arming YES, NO, or Dual Stance.
    pub fn arm_stance(ctx: Context<ArmStance>, position_id: u64, params: ArmParams) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::Open, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp < m.gicot_ts, StanceError::GicotPassed);
        validate_branch_params(&params)?;

        let vault_before = ctx.accounts.vault.amount;
        token::transfer(
            CpiContext::new(ctx.accounts.token_program.to_account_info(), Transfer {
                from: ctx.accounts.owner_token_account.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            }),
            params.deposit_u64,
        )?;
        ctx.accounts.vault.reload()?;
        let received = ctx.accounts.vault.amount.checked_sub(vault_before)
            .ok_or_else(|| error!(StanceError::MathOverflow))?;
        require!(received == params.deposit_u64, StanceError::DepositBalanceMismatch);

        apply_branch_pools(m, &params, true)?;

        let p = &mut ctx.accounts.position;
        p.market = m.key();
        p.owner = ctx.accounts.owner.key();
        p.position_id = position_id;
        p.deposit_u64 = params.deposit_u64;
        p.yes_armed = params.yes_armed;
        p.yes_is_long = params.yes_is_long;
        p.yes_tier = params.yes_tier;
        p.yes_leverage_bps = params.yes_leverage_bps;
        p.no_armed = params.no_armed;
        p.no_is_short = params.no_is_short;
        p.no_tier = params.no_tier;
        p.no_leverage_bps = params.no_leverage_bps;
        p.claimed = false;
        p.bump = ctx.bumps.position;

        emit!(StanceArmed { market: m.key(), owner: p.owner, position_id, deposit_u64: p.deposit_u64, yes_armed: p.yes_armed, no_armed: p.no_armed });
        Ok(())
    }

    /// Cancels a ticket cleanly before GICOT cutoff, rolling back pools and refunding 100% USDC.
    pub fn disarm_stance(ctx: Context<DisarmStance>, position_id: u64) -> Result<()> {
        let m = &mut ctx.accounts.market;
        let p = &mut ctx.accounts.position;
        require!(m.phase == MarketPhase::Open, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp < m.gicot_ts, StanceError::GicotPassed);
        require!(!p.claimed, StanceError::AlreadyClaimed);
        let refund = p.deposit_u64;

        // Checks-Effects-Interactions ([web3:sc_bugs_defihacklabs_l2-p5-005]).
        p.claimed = true;
        let snap = p.as_arm_params();
        apply_branch_pools(m, &snap, false)?;

        let (pm_key, bump) = (m.pm_amm_market, m.bump);
        vault_payout(
            &ctx.accounts.token_program.to_account_info(), &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.owner_token_account.to_account_info(), &ctx.accounts.market.to_account_info(),
            pm_key, bump, refund,
        )?;
        emit!(StanceDisarmed { market: ctx.accounts.market.key(), owner: ctx.accounts.owner.key(), position_id, refund_u64: refund });
        Ok(())
    }

    /// Permissionless crank reading live EwanSpark/pmAMM resolution bytes and activating winning branch.
    pub fn sync_resolution(ctx: Context<SyncResolution>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::Open || m.phase == MarketPhase::GicotLocked, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp >= m.gicot_ts, StanceError::BeforeGicot);
        let pm = verify_and_read_pm_amm_market(&ctx.accounts.pm_amm_market)?;
        require!(pm.resolved && pm.outcome_set, StanceError::PmAmmNotResolved);
        m.winning_yes = pm.winning_outcome;
        m.phase = if pm.winning_outcome { MarketPhase::ActivatedYes } else { MarketPhase::ActivatedNo };
        emit!(ResolutionSynced { market: m.key(), pm_amm_market: m.pm_amm_market, winning_yes: m.winning_yes });
        Ok(())
    }

    /// Locks post-event spot price once settlement_ts passes and opens conserved payout claims.
    pub fn settle_market(ctx: Context<SettleMarket>, settlement_price_e6: u64) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::ActivatedYes || m.phase == MarketPhase::ActivatedNo, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp >= m.settlement_ts, StanceError::BeforeSettlementTime);
        require!(settlement_price_e6 > 0, StanceError::InvalidSettlementPrice);
        m.settlement_price_e6 = settlement_price_e6;
        m.phase = MarketPhase::Settled;
        emit!(MarketSettled { market: m.key(), winning_yes: m.winning_yes, settlement_price_e6 });
        Ok(())
    }

    /// Transfers exact conserved payout or 100% dead-branch refund ([web3:yaworski_real_world_bug_hunting-p4-021]).
    pub fn claim_payout(ctx: Context<ClaimPayout>, position_id: u64) -> Result<()> {
        let m = &mut ctx.accounts.market;
        let p = &mut ctx.accounts.position;
        require!(m.phase == MarketPhase::Settled, StanceError::InvalidPhase);
        require!(!p.claimed, StanceError::AlreadyClaimed);

        let breakdown = compute_ticket_payout(m, p)?;
        p.claimed = true;
        mutate_slot(&mut m.total_vault_claimed, breakdown.payout_u64, true)?;
        require!(m.total_vault_claimed <= m.total_vault_deposited, StanceError::MathOverflow);

        let (pm_key, bump) = (m.pm_amm_market, m.bump);
        vault_payout(
            &ctx.accounts.token_program.to_account_info(), &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.owner_token_account.to_account_info(), &ctx.accounts.market.to_account_info(),
            pm_key, bump, breakdown.payout_u64,
        )?;
        emit!(PayoutClaimed { market: ctx.accounts.market.key(), owner: p.owner, position_id, payout_u64: breakdown.payout_u64, is_dead_refund: breakdown.is_dead_refund });
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializeMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: Verified in handler for PM_AMM_PROGRAM_ID owner + Market 8-byte discriminator.
    pub pm_amm_market: UncheckedAccount<'info>,
    /// CHECK: Verified in handler for PM_AMM_PROGRAM_ID owner + Pool 8-byte discriminator + market link.
    pub pm_amm_pool: UncheckedAccount<'info>,
    pub collateral_mint: Account<'info, Mint>,
    #[account(init, payer = authority, space = 8 + StanceMarket::INIT_SPACE, seeds = [MARKET_SEED, pm_amm_market.key().as_ref()], bump)]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(init, payer = authority, token::mint = collateral_mint, token::authority = market, seeds = [VAULT_SEED, market.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct UpdateStrikes<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ StanceError::Unauthorized, seeds = [MARKET_SEED, market.pm_amm_market.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, StanceMarket>>,
}

#[derive(Accounts)]
#[instruction(position_id: u64)]
pub struct ArmStance<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.pm_amm_market.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(init, payer = owner, space = 8 + StancePosition::INIT_SPACE, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()], bump)]
    pub position: Box<Account<'info, StancePosition>>,
    #[account(mut, constraint = owner_token_account.mint == market.collateral_mint @ StanceError::InvalidCollateralMint, constraint = owner_token_account.owner == owner.key() @ StanceError::Unauthorized, constraint = owner_token_account.key() != vault.key() @ StanceError::Unauthorized)]
    pub owner_token_account: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = market.vault, token::mint = market.collateral_mint, token::authority = market)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(position_id: u64)]
pub struct DisarmStance<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.pm_amm_market.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(mut, close = owner, has_one = market, has_one = owner @ StanceError::Unauthorized, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()], bump = position.bump)]
    pub position: Box<Account<'info, StancePosition>>,
    #[account(mut, constraint = owner_token_account.mint == market.collateral_mint @ StanceError::InvalidCollateralMint, constraint = owner_token_account.owner == owner.key() @ StanceError::Unauthorized, constraint = owner_token_account.key() != vault.key() @ StanceError::Unauthorized)]
    pub owner_token_account: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = market.vault, token::mint = market.collateral_mint, token::authority = market)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SyncResolution<'info> {
    #[account(mut, has_one = pm_amm_market, seeds = [MARKET_SEED, market.pm_amm_market.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, StanceMarket>>,
    /// CHECK: Verified in handler for PM_AMM_PROGRAM_ID owner + Market 8-byte discriminator.
    pub pm_amm_market: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SettleMarket<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ StanceError::Unauthorized, seeds = [MARKET_SEED, market.pm_amm_market.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, StanceMarket>>,
}

#[derive(Accounts)]
#[instruction(position_id: u64)]
pub struct ClaimPayout<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.pm_amm_market.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(mut, has_one = market, has_one = owner @ StanceError::Unauthorized, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()], bump = position.bump)]
    pub position: Box<Account<'info, StancePosition>>,
    #[account(mut, constraint = owner_token_account.mint == market.collateral_mint @ StanceError::InvalidCollateralMint, constraint = owner_token_account.owner == owner.key() @ StanceError::Unauthorized, constraint = owner_token_account.key() != vault.key() @ StanceError::Unauthorized)]
    pub owner_token_account: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = market.vault, token::mint = market.collateral_mint, token::authority = market)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[event]
pub struct MarketInitialized { pub market: Pubkey, pub pm_amm_market: Pubkey, pub gicot_ts: i64, pub resolution_ts: i64, pub settlement_ts: i64 }
#[event]
pub struct StanceArmed { pub market: Pubkey, pub owner: Pubkey, pub position_id: u64, pub deposit_u64: u64, pub yes_armed: bool, pub no_armed: bool }
#[event]
pub struct StanceDisarmed { pub market: Pubkey, pub owner: Pubkey, pub position_id: u64, pub refund_u64: u64 }
#[event]
pub struct ResolutionSynced { pub market: Pubkey, pub pm_amm_market: Pubkey, pub winning_yes: bool }
#[event]
pub struct MarketSettled { pub market: Pubkey, pub winning_yes: bool, pub settlement_price_e6: u64 }
#[event]
pub struct PayoutClaimed { pub market: Pubkey, pub owner: Pubkey, pub position_id: u64, pub payout_u64: u64, pub is_dead_refund: bool }
