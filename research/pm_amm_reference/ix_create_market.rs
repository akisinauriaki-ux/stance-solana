use anchor_lang::prelude::*;
use anchor_spl::token::Token;
use anchor_spl::token_interface::{Mint as InterfaceMint, TokenInterface};

use crate::constants::*;
use crate::errors::PmAmmError;
use crate::state::{Market, Registry};

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [REGISTRY_SEED],
        bump = registry.bump,
    )]
    pub registry: Account<'info, Registry>,

    #[account(
        init,
        payer = authority,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, (registry.market_count + 1).to_le_bytes().as_ref()],
        bump,
    )]
    pub market: Account<'info, Market>,

    /// The collateral token mint (e.g. USDG) — supports both SPL Token and Token-2022
    pub collateral_mint: InterfaceAccount<'info, InterfaceMint>,

    #[account(
        init,
        payer = authority,
        mint::decimals = TOKEN_DECIMALS,
        mint::authority = market,
        seeds = [YES_MINT_SEED, market.key().as_ref()],
        bump,
    )]
    pub yes_mint: InterfaceAccount<'info, InterfaceMint>,

    #[account(
        init,
        payer = authority,
        mint::decimals = TOKEN_DECIMALS,
        mint::authority = market,
        seeds = [NO_MINT_SEED, market.key().as_ref()],
        bump,
    )]
    pub no_mint: InterfaceAccount<'info, InterfaceMint>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn handler(ctx: Context<CreateMarket>, resolution_time: i64, title: String) -> Result<()> {
    let clock = Clock::get()?;
    require!(
        resolution_time > clock.unix_timestamp,
        PmAmmError::InvalidResolutionTime
    );
    require!(title.len() <= 128, PmAmmError::InvalidInput);

    // Auto-increment market ID (checked for overflow)
    let registry = &mut ctx.accounts.registry;
    registry.market_count = registry.market_count.checked_add(1)
        .ok_or(PmAmmError::MathOverflow)?;
    let market_id = registry.market_count;

    let market = &mut ctx.accounts.market;
    market.authority = ctx.accounts.authority.key();
    market.yes_mint = ctx.accounts.yes_mint.key();
    market.no_mint = ctx.accounts.no_mint.key();
    market.collateral_mint = ctx.accounts.collateral_mint.key();
    market.resolution_time = resolution_time;
    market.resolved = false;
    market.winning_outcome = false;
    market.outcome_set = false;
    market.market_id = market_id;
    market.title = title;
    market.bump = ctx.bumps.market;

    msg!("Market created: id={}", market_id);

    Ok(())
}
