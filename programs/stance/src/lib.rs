#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

pub mod errors;
pub mod math;
pub mod pm_amm_reader;
pub mod pyth_reader;
pub mod state;

#[cfg(test)]
mod tests;

use errors::StanceError;
use math::{active_risk_stake, compute_ticket_payout, MAX_LEV_BPS, MIN_LEV_BPS};
use pm_amm_reader::{verify_and_read_pm_amm_market, verify_and_read_pm_amm_pool};
use pyth_reader::verify_and_read_pyth_v2;
use state::{
    ArmParams, MarketPhase, StanceMarket, StancePosition, MARKET_SEED, MAX_EXPIRY_GRACE_SEC,
    MIN_EXPIRY_GRACE_SEC, POSITION_SEED, VAULT_SEED,
};

declare_id!("7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5");

fn validate_strikes(spot: u64, yes_s: &[u64; 3], no_s: &[u64; 3]) -> Result<()> {
    require!(spot > 0, StanceError::InvalidStrike);
    for s in yes_s.iter().chain(no_s.iter()) {
        require!(*s > 0, StanceError::InvalidStrike);
    }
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

pub(crate) fn verify_expected_strikes(m: &StanceMarket, p: &ArmParams) -> Result<()> {
    if p.yes_armed {
        let strike = *m
            .yes_strikes_e6
            .get(usize::from(p.yes_tier))
            .ok_or_else(|| error!(StanceError::InvalidTier))?;
        require!(strike == p.expected_yes_strike_e6, StanceError::StrikeSlippageMismatch);
    }
    if p.no_armed {
        let strike = *m
            .no_strikes_e6
            .get(usize::from(p.no_tier))
            .ok_or_else(|| error!(StanceError::InvalidTier))?;
        require!(strike == p.expected_no_strike_e6, StanceError::StrikeSlippageMismatch);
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
        let tier = usize::from(p.yes_tier);
        let (p_arr, r_arr) = if p.yes_is_long {
            (&mut m.yes_long_pool, &mut m.yes_long_risk)
        } else {
            (&mut m.yes_short_pool, &mut m.yes_short_risk)
        };
        let p_slot = p_arr.get_mut(tier).ok_or_else(|| error!(StanceError::InvalidTier))?;
        let r_slot = r_arr.get_mut(tier).ok_or_else(|| error!(StanceError::InvalidTier))?;
        mutate_slot(p_slot, p.deposit_u64, add)?;
        mutate_slot(r_slot, risk, add)?;
    }
    if p.no_armed {
        let (risk, _) = active_risk_stake(p.deposit_u64, p.no_leverage_bps)?;
        let tier = usize::from(p.no_tier);
        let (p_arr, r_arr) = if p.no_is_short {
            (&mut m.no_short_pool, &mut m.no_short_risk)
        } else {
            (&mut m.no_long_pool, &mut m.no_long_risk)
        };
        let p_slot = p_arr.get_mut(tier).ok_or_else(|| error!(StanceError::InvalidTier))?;
        let r_slot = r_arr.get_mut(tier).ok_or_else(|| error!(StanceError::InvalidTier))?;
        mutate_slot(p_slot, p.deposit_u64, add)?;
        mutate_slot(r_slot, risk, add)?;
    }
    mutate_slot(&mut m.total_vault_deposited, p.deposit_u64, add)
}

#[allow(clippy::too_many_arguments)]
fn vault_payout<'info>(
    token_program: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    dest: &AccountInfo<'info>,
    market_auth: &AccountInfo<'info>,
    pm_key: Pubkey,
    auth_key: Pubkey,
    bump: u8,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let seeds: &[&[u8]] = &[MARKET_SEED, pm_key.as_ref(), auth_key.as_ref(), &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            token_program.clone(),
            Transfer {
                from: vault.clone(),
                to: dest.clone(),
                authority: market_auth.clone(),
            },
            &[seeds],
        ),
        amount,
    )
}

#[program]
pub mod stance {
    use super::*;

    /// Initializes a Stance vault bound zero-CPI to live EwanSpark/pmAMM Market + Pool
    /// and a canonical 32-byte Pyth Hermes price feed ID for permissionless settlement.
    /// PDA includes `authority` to prevent canonical PDA squatting.
    #[allow(clippy::too_many_arguments)]
    pub fn initialize_market(
        ctx: Context<InitializeMarket>,
        pyth_feed_id: [u8; 32],
        gicot_ts: i64,
        settlement_ts: i64,
        expiry_grace_sec: i64,
        spot_anchor_e6: u64,
        yes_strikes_e6: [u64; 3],
        no_strikes_e6: [u64; 3],
    ) -> Result<()> {
        let pm = verify_and_read_pm_amm_market(&ctx.accounts.pm_amm_market)?;
        let pool = verify_and_read_pm_amm_pool(
            &ctx.accounts.pm_amm_pool,
            &ctx.accounts.pm_amm_market.key(),
        )?;
        require!(pool.total_collateral > 0, StanceError::InvalidPmAmmData);
        require!(!pm.resolved && !pm.outcome_set, StanceError::PmAmmAlreadyResolved);
        require!(ctx.accounts.collateral_mint.decimals == 6, StanceError::InvalidCollateralDecimals);
        require!(pyth_feed_id != [0u8; 32], StanceError::InvalidPythFeed);
        require!(
            (MIN_EXPIRY_GRACE_SEC..=MAX_EXPIRY_GRACE_SEC).contains(&expiry_grace_sec),
            StanceError::InvalidGraceWindow
        );

        let now = Clock::get()?.unix_timestamp;
        require!(
            now < gicot_ts
                && gicot_ts < pm.resolution_time
                && pm.resolution_time < settlement_ts
                && settlement_ts.checked_add(expiry_grace_sec).is_some(),
            StanceError::InvalidTimestamps
        );
        validate_strikes(spot_anchor_e6, &yes_strikes_e6, &no_strikes_e6)?;

        let m = &mut ctx.accounts.market;
        m.authority = ctx.accounts.authority.key();
        m.pm_amm_market = ctx.accounts.pm_amm_market.key();
        m.pm_amm_pool = ctx.accounts.pm_amm_pool.key();
        m.collateral_mint = ctx.accounts.collateral_mint.key();
        m.vault = ctx.accounts.vault.key();
        m.pyth_feed_id = pyth_feed_id;
        m.gicot_ts = gicot_ts;
        m.resolution_ts = pm.resolution_time;
        m.settlement_ts = settlement_ts;
        m.expiry_grace_sec = expiry_grace_sec;
        m.spot_anchor_e6 = spot_anchor_e6;
        m.yes_strikes_e6 = yes_strikes_e6;
        m.no_strikes_e6 = no_strikes_e6;
        m.phase = MarketPhase::Open;
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;

        emit!(MarketInitialized {
            market: m.key(),
            authority: m.authority,
            pm_amm_market: m.pm_amm_market,
            pyth_feed_id,
            gicot_ts,
            resolution_ts: m.resolution_ts,
            settlement_ts,
            expiry_grace_sec,
        });
        Ok(())
    }

    /// Updates 3-tier no-arbitrage strikes ONLY while OPEN, before GICOT, and with zero locked deposits
    /// so authority can never move strikes against armed depositors.
    pub fn update_strikes(
        ctx: Context<UpdateStrikes>,
        spot_anchor_e6: u64,
        yes_strikes_e6: [u64; 3],
        no_strikes_e6: [u64; 3],
    ) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::Open, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp < m.gicot_ts, StanceError::GicotPassed);
        require!(m.total_vault_deposited == 0, StanceError::DepositsAlreadyLocked);
        validate_strikes(spot_anchor_e6, &yes_strikes_e6, &no_strikes_e6)?;
        m.spot_anchor_e6 = spot_anchor_e6;
        m.yes_strikes_e6 = yes_strikes_e6;
        m.no_strikes_e6 = no_strikes_e6;
        emit!(StrikesUpdated {
            market: m.key(),
            spot_anchor_e6,
            yes_strikes_e6,
            no_strikes_e6,
        });
        Ok(())
    }

    /// Locks one USDC deposit for ticket (owner, position_id), arming YES, NO, or Dual Stance.
    pub fn arm_stance(ctx: Context<ArmStance>, position_id: u64, params: ArmParams) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::Open, StanceError::InvalidPhase);
        require!(Clock::get()?.unix_timestamp < m.gicot_ts, StanceError::GicotPassed);
        validate_branch_params(&params)?;
        verify_expected_strikes(m, &params)?;

        let vault_before = ctx.accounts.vault.amount;
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.owner_token_account.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            params.deposit_u64,
        )?;
        ctx.accounts.vault.reload()?;
        let received = ctx
            .accounts
            .vault
            .amount
            .checked_sub(vault_before)
            .ok_or_else(|| error!(StanceError::MathOverflow))?;
        require!(received == params.deposit_u64, StanceError::DepositBalanceMismatch);

        apply_branch_pools(m, &params, true)?;

        let p = &mut ctx.accounts.position;
        p.market = m.key();
        p.owner = ctx.accounts.owner.key();
        p.position_id = position_id;
        p.deposit_u64 = params.deposit_u64;
        p.yes_armed = params.yes_armed;
        p.yes_is_long = if params.yes_armed { params.yes_is_long } else { false };
        p.yes_tier = if params.yes_armed { params.yes_tier } else { 0 };
        p.yes_leverage_bps = if params.yes_armed { params.yes_leverage_bps } else { 0 };
        p.no_armed = params.no_armed;
        p.no_is_short = if params.no_armed { params.no_is_short } else { false };
        p.no_tier = if params.no_armed { params.no_tier } else { 0 };
        p.no_leverage_bps = if params.no_armed { params.no_leverage_bps } else { 0 };
        p.claimed = false;
        p.bump = ctx.bumps.position;

        emit!(StanceArmed {
            market: m.key(),
            owner: p.owner,
            position_id,
            deposit_u64: p.deposit_u64,
            yes_armed: p.yes_armed,
            no_armed: p.no_armed,
        });
        Ok(())
    }

    /// Cancels a ticket cleanly before GICOT cutoff, rolling back pools, closing rent, and refunding 100% USDC.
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

        let (pm_key, auth_key, bump) = (m.pm_amm_market, m.authority, m.bump);
        vault_payout(
            &ctx.accounts.token_program.to_account_info(),
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.owner_token_account.to_account_info(),
            &ctx.accounts.market.to_account_info(),
            pm_key,
            auth_key,
            bump,
            refund,
        )?;
        emit!(StanceDisarmed {
            market: ctx.accounts.market.key(),
            owner: ctx.accounts.owner.key(),
            position_id,
            refund_u64: refund,
        });
        Ok(())
    }

    /// Permissionless crank reading live EwanSpark/pmAMM resolution bytes and activating winning branch.
    pub fn sync_resolution(ctx: Context<SyncResolution>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.phase == MarketPhase::Open, StanceError::InvalidPhase);
        let now = Clock::get()?.unix_timestamp;
        let unlock_ts = m
            .settlement_ts
            .checked_add(m.expiry_grace_sec)
            .ok_or_else(|| error!(StanceError::MathOverflow))?;
        require!(now >= m.gicot_ts, StanceError::BeforeGicot);
        require!(now < unlock_ts, StanceError::SettlementWindowExpired);
        let pm = verify_and_read_pm_amm_market(&ctx.accounts.pm_amm_market)?;
        require!(pm.resolved && pm.outcome_set, StanceError::PmAmmNotResolved);
        m.winning_yes = pm.winning_outcome;
        m.phase = if pm.winning_outcome {
            MarketPhase::ActivatedYes
        } else {
            MarketPhase::ActivatedNo
        };
        emit!(ResolutionSynced {
            market: m.key(),
            pm_amm_market: m.pm_amm_market,
            winning_yes: m.winning_yes,
        });
        Ok(())
    }

    /// Permissionless oracle settlement: reads canonical Pyth Receiver `PriceUpdateV2` account,
    /// verifies `VerificationLevel::Full`, exact `feed_id`, freshness (`<= 120s`), and confidence
    /// ratio (`<= 200 bps`), normalizing to micro-USDC (`10^6`). Zero single-key admin price input.
    pub fn settle_market(ctx: Context<SettleMarket>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(
            m.phase == MarketPhase::ActivatedYes || m.phase == MarketPhase::ActivatedNo,
            StanceError::InvalidPhase
        );
        let now = Clock::get()?.unix_timestamp;
        let unlock_ts = m
            .settlement_ts
            .checked_add(m.expiry_grace_sec)
            .ok_or_else(|| error!(StanceError::MathOverflow))?;
        require!(now >= m.settlement_ts, StanceError::BeforeSettlementTime);
        require!(now < unlock_ts, StanceError::SettlementWindowExpired);

        let pyth = verify_and_read_pyth_v2(
            &ctx.accounts.pyth_price_update,
            &m.pyth_feed_id,
            now,
            m.settlement_ts,
            unlock_ts,
        )?;
        m.settlement_price_e6 = pyth.price_e6;
        m.settlement_publish_ts = pyth.publish_time;
        m.phase = MarketPhase::Settled;
        emit!(MarketSettled {
            market: m.key(),
            winning_yes: m.winning_yes,
            settlement_price_e6: pyth.price_e6,
            conf_e6: pyth.conf_e6,
            publish_time: pyth.publish_time,
        });
        Ok(())
    }

    /// Permissionless liveness escape hatch ([sa:tigerbeetle_vopr_dst:patterns:0]):
    /// If the upstream pm-AMM never resolves or oracle settlement never completes within
    /// `settlement_ts + expiry_grace_sec`, anyone may unlock 100% principal refunds.
    pub fn expire_market(ctx: Context<ExpireMarket>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(
            m.phase == MarketPhase::Open
                || m.phase == MarketPhase::ActivatedYes
                || m.phase == MarketPhase::ActivatedNo,
            StanceError::InvalidPhase
        );
        let unlock_ts = m
            .settlement_ts
            .checked_add(m.expiry_grace_sec)
            .ok_or_else(|| error!(StanceError::MathOverflow))?;
        let now = Clock::get()?.unix_timestamp;
        require!(now >= unlock_ts, StanceError::BeforeExpiryGrace);
        m.phase = MarketPhase::ExpiredRefund;
        emit!(MarketExpiredForRefund {
            market: m.key(),
            triggered_at: now,
        });
        Ok(())
    }

    /// Transfers exact conserved payout, 100% dead-branch refund, or 100% emergency expiry refund,
    /// closing the `StancePosition` PDA to return rent lamports to `owner`.
    pub fn claim_payout(ctx: Context<ClaimPayout>, position_id: u64) -> Result<()> {
        let m = &mut ctx.accounts.market;
        let p = &mut ctx.accounts.position;
        require!(
            m.phase == MarketPhase::Settled || m.phase == MarketPhase::ExpiredRefund,
            StanceError::InvalidPhase
        );
        require!(!p.claimed, StanceError::AlreadyClaimed);

        let breakdown = compute_ticket_payout(m, p)?;
        p.claimed = true;
        mutate_slot(&mut m.total_vault_claimed, breakdown.payout_u64, true)?;
        require!(m.total_vault_claimed <= m.total_vault_deposited, StanceError::MathOverflow);

        let (pm_key, auth_key, bump) = (m.pm_amm_market, m.authority, m.bump);
        vault_payout(
            &ctx.accounts.token_program.to_account_info(),
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.owner_token_account.to_account_info(),
            &ctx.accounts.market.to_account_info(),
            pm_key,
            auth_key,
            bump,
            breakdown.payout_u64,
        )?;
        emit!(PayoutClaimed {
            market: ctx.accounts.market.key(),
            owner: p.owner,
            position_id,
            payout_u64: breakdown.payout_u64,
            is_dead_refund: breakdown.is_dead_refund,
        });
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
    #[account(
        init,
        payer = authority,
        space = 8 + StanceMarket::INIT_SPACE,
        seeds = [MARKET_SEED, pm_amm_market.key().as_ref(), authority.key().as_ref()],
        bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(
        init,
        payer = authority,
        token::mint = collateral_mint,
        token::authority = market,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct UpdateStrikes<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        has_one = authority @ StanceError::Unauthorized,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
}

#[derive(Accounts)]
#[instruction(position_id: u64)]
pub struct ArmStance<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(
        init,
        payer = owner,
        space = 8 + StancePosition::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()],
        bump
    )]
    pub position: Box<Account<'info, StancePosition>>,
    #[account(
        mut,
        constraint = owner_token_account.mint == market.collateral_mint @ StanceError::InvalidCollateralMint,
        constraint = owner_token_account.owner == owner.key() @ StanceError::Unauthorized,
        constraint = owner_token_account.key() != vault.key() @ StanceError::Unauthorized
    )]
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
    #[account(
        mut,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
    #[account(
        mut,
        close = owner,
        has_one = market,
        has_one = owner @ StanceError::Unauthorized,
        seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()],
        bump = position.bump
    )]
    pub position: Box<Account<'info, StancePosition>>,
    #[account(
        mut,
        constraint = owner_token_account.mint == market.collateral_mint @ StanceError::InvalidCollateralMint,
        constraint = owner_token_account.owner == owner.key() @ StanceError::Unauthorized,
        constraint = owner_token_account.key() != vault.key() @ StanceError::Unauthorized
    )]
    pub owner_token_account: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = market.vault, token::mint = market.collateral_mint, token::authority = market)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SyncResolution<'info> {
    #[account(
        mut,
        has_one = pm_amm_market,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
    /// CHECK: Verified in handler for PM_AMM_PROGRAM_ID owner + Market 8-byte discriminator.
    pub pm_amm_market: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SettleMarket<'info> {
    #[account(
        mut,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
    /// CHECK: Verified in handler for PYTH_RECEIVER_PROGRAM_ID owner, PriceUpdateV2 discriminator,
    /// VerificationLevel::Full, exact market.pyth_feed_id, staleness <= 120s, and conf <= 200 bps.
    pub pyth_price_update: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ExpireMarket<'info> {
    #[account(
        mut,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
}

#[derive(Accounts)]
#[instruction(position_id: u64)]
pub struct ClaimPayout<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.pm_amm_market.as_ref(), market.authority.as_ref()],
        bump = market.bump
    )]
    pub market: Box<Account<'info, StanceMarket>>,
    /// Safe to close after terminal phase (`Settled` or `ExpiredRefund`) because `arm_stance`
    /// requires `MarketPhase::Open` and transitions are strictly monotonic.
    #[account(
        mut,
        close = owner,
        has_one = market,
        has_one = owner @ StanceError::Unauthorized,
        seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()],
        bump = position.bump
    )]
    pub position: Box<Account<'info, StancePosition>>,
    #[account(
        mut,
        constraint = owner_token_account.mint == market.collateral_mint @ StanceError::InvalidCollateralMint,
        constraint = owner_token_account.owner == owner.key() @ StanceError::Unauthorized,
        constraint = owner_token_account.key() != vault.key() @ StanceError::Unauthorized
    )]
    pub owner_token_account: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = market.vault, token::mint = market.collateral_mint, token::authority = market)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[event]
pub struct MarketInitialized {
    pub market: Pubkey,
    pub authority: Pubkey,
    pub pm_amm_market: Pubkey,
    pub pyth_feed_id: [u8; 32],
    pub gicot_ts: i64,
    pub resolution_ts: i64,
    pub settlement_ts: i64,
    pub expiry_grace_sec: i64,
}
#[event]
pub struct StrikesUpdated {
    pub market: Pubkey,
    pub spot_anchor_e6: u64,
    pub yes_strikes_e6: [u64; 3],
    pub no_strikes_e6: [u64; 3],
}
#[event]
pub struct StanceArmed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub position_id: u64,
    pub deposit_u64: u64,
    pub yes_armed: bool,
    pub no_armed: bool,
}
#[event]
pub struct StanceDisarmed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub position_id: u64,
    pub refund_u64: u64,
}
#[event]
pub struct ResolutionSynced {
    pub market: Pubkey,
    pub pm_amm_market: Pubkey,
    pub winning_yes: bool,
}
#[event]
pub struct MarketSettled {
    pub market: Pubkey,
    pub winning_yes: bool,
    pub settlement_price_e6: u64,
    pub conf_e6: u64,
    pub publish_time: i64,
}
#[event]
pub struct MarketExpiredForRefund {
    pub market: Pubkey,
    pub triggered_at: i64,
}
#[event]
pub struct PayoutClaimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub position_id: u64,
    pub payout_u64: u64,
    pub is_dead_refund: bool,
}
