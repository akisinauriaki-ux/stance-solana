use anchor_lang::prelude::*;

use crate::errors::PmAmmError;
use crate::state::Market;

#[derive(Accounts)]
pub struct ResolveMarket<'info> {
    #[account(
        constraint = authority.key() == market.authority @ PmAmmError::InvalidInput,
    )]
    pub authority: Signer<'info>,

    #[account(
        mut,
        constraint = !market.resolved @ PmAmmError::MarketAlreadyResolved,
    )]
    pub market: Account<'info, Market>,
}

pub fn handler(ctx: Context<ResolveMarket>, winning_outcome: bool) -> Result<()> {
    let clock = Clock::get()?;
    let market = &mut ctx.accounts.market;

    require!(
        market.is_expired(clock.unix_timestamp),
        PmAmmError::MarketNotExpired
    );

    market.resolved = true;
    market.winning_outcome = winning_outcome;
    market.outcome_set = true;

    msg!(
        "Market resolved: id={}, outcome={}",
        market.market_id,
        if winning_outcome { "YES" } else { "NO" }
    );

    Ok(())
}
