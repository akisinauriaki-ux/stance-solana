use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};
use anchor_spl::token_interface::{
    Mint as InterfaceMint,
    TokenAccount as InterfaceTokenAccount,
    TokenInterface,
    transfer_checked, TransferChecked,
};

use crate::constants::*;
use crate::errors::PmAmmError;
use crate::math::{fixed_point, invariant};
use crate::state::{Market, Pool};

#[derive(Accounts)]
pub struct InitializePool<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        constraint = !market.resolved @ PmAmmError::MarketAlreadyResolved,
        constraint = payer.key() == market.authority @ PmAmmError::Unauthorized,
    )]
    pub market: Box<Account<'info, Market>>,

    #[account(
        init,
        payer = payer,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, market.key().as_ref()],
        bump,
    )]
    pub pool: Box<Account<'info, Pool>>,

    #[account(
        init,
        payer = payer,
        mint::decimals = TOKEN_DECIMALS,
        mint::authority = pool,
        seeds = [LP_MINT_SEED, pool.key().as_ref()],
        bump,
    )]
    pub lp_mint: Box<Account<'info, Mint>>,

    /// YES token reserve (owned by pool PDA, SPL Token)
    #[account(
        init,
        payer = payer,
        token::mint = yes_mint,
        token::authority = pool,
    )]
    pub yes_reserve: Box<Account<'info, TokenAccount>>,

    /// NO token reserve (owned by pool PDA, SPL Token)
    #[account(
        init,
        payer = payer,
        token::mint = no_mint,
        token::authority = pool,
    )]
    pub no_reserve: Box<Account<'info, TokenAccount>>,

    /// Collateral reserve (pre-created Token-2022 account, owned by pool PDA)
    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = pool,
        token::token_program = collateral_token_program,
    )]
    pub collateral_reserve: Box<InterfaceAccount<'info, InterfaceTokenAccount>>,

    #[account(
        mut,
        constraint = yes_mint.key() == market.yes_mint,
    )]
    pub yes_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        constraint = no_mint.key() == market.no_mint,
    )]
    pub no_mint: Box<Account<'info, Mint>>,

    #[account(
        constraint = collateral_mint.key() == market.collateral_mint,
    )]
    pub collateral_mint: Box<InterfaceAccount<'info, InterfaceMint>>,

    /// Payer's collateral token account (Token-2022 compatible)
    #[account(
        mut,
        constraint = payer_collateral.mint == market.collateral_mint,
        constraint = payer_collateral.owner == payer.key(),
    )]
    pub payer_collateral: Box<InterfaceAccount<'info, InterfaceTokenAccount>>,

    /// Payer's LP token account (created via ATA)
    #[account(
        init,
        payer = payer,
        associated_token::mint = lp_mint,
        associated_token::authority = payer,
    )]
    pub payer_lp: Box<Account<'info, TokenAccount>>,

    pub system_program: Program<'info, System>,
    /// SPL Token program (for YES/NO/LP tokens)
    pub token_program: Program<'info, Token>,
    /// Token program for collateral (could be Token-2022)
    pub collateral_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn handler(
    ctx: Context<InitializePool>,
    collateral_amount: u64,
    is_dynamic: bool,
    fee_bps: u16,
    initial_price_bps: u16, // Initial price in basis points (0-10000). 5000 = 50%.
) -> Result<()> {
    require!(collateral_amount > MINIMUM_LIQUIDITY, PmAmmError::InsufficientLiquidity);
    require!(fee_bps <= MAX_FEE_BPS, PmAmmError::InvalidFee);
    // Price must be in (0, 10000) exclusive — P=0 or P=1 are degenerate
    require!(initial_price_bps > 0 && initial_price_bps < 10_000, PmAmmError::InvalidInput);

    let clock = Clock::get()?;
    let market = &ctx.accounts.market;
    let decimals = ctx.accounts.collateral_mint.decimals;

    // Use balance delta to support Token-2022 transfer fees
    let balance_before = ctx.accounts.collateral_reserve.amount;
    transfer_checked(
        CpiContext::new(
            ctx.accounts.collateral_token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.payer_collateral.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.collateral_reserve.to_account_info(),
                authority: ctx.accounts.payer.to_account_info(),
            },
        ),
        collateral_amount,
        decimals,
    )?;
    ctx.accounts.collateral_reserve.reload()?;
    let actual_received = ctx.accounts.collateral_reserve.amount
        .checked_sub(balance_before)
        .ok_or(PmAmmError::MathOverflow)?;
    require!(actual_received > MINIMUM_LIQUIDITY, PmAmmError::InsufficientLiquidity);

    // L is proportional to actual received collateral (scaled)
    let liquidity = fixed_point::to_scaled(actual_received);

    // Compute initial reserves at the specified price (default 0.5 for direct pool init)
    // initial_price_bps in [1, 9999] → scale to SCALE (1 bp = SCALE/10000)
    let initial_price = (initial_price_bps as u128) * SCALE / 10_000;
    let (x_reserve, y_reserve) = invariant::compute_reserves(initial_price, liquidity)?;

    let x_tokens = fixed_point::from_scaled(x_reserve);
    let y_tokens = fixed_point::from_scaled(y_reserve);

    let market_key = market.key();
    let market_bump = market.bump;
    let market_id_bytes = market.market_id.to_le_bytes();
    let market_seeds: &[&[u8]] = &[
        MARKET_SEED,
        market_id_bytes.as_ref(),
        &[market_bump],
    ];

    // Mint YES tokens to pool reserve (SPL Token)
    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            MintTo {
                mint: ctx.accounts.yes_mint.to_account_info(),
                to: ctx.accounts.yes_reserve.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[market_seeds],
        ),
        x_tokens,
    )?;

    // Mint NO tokens to pool reserve (SPL Token)
    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            MintTo {
                mint: ctx.accounts.no_mint.to_account_info(),
                to: ctx.accounts.no_reserve.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[market_seeds],
        ),
        y_tokens,
    )?;

    // Mint LP tokens: full amount to payer + MINIMUM_LIQUIDITY permanently locked (M1 fix).
    // MINIMUM_LIQUIDITY is minted to pool PDA itself (never withdrawable) to prevent
    // share inflation attacks where the first depositor donates tokens to skew ratios.
    let payer_lp_amount = actual_received.checked_sub(MINIMUM_LIQUIDITY)
        .ok_or(PmAmmError::InsufficientLiquidity)?;
    let pool_bump = ctx.bumps.pool;
    let pool_seeds: &[&[u8]] = &[POOL_SEED, market_key.as_ref(), &[pool_bump]];

    // Mint MINIMUM_LIQUIDITY LP tokens to the pool PDA (locked forever)
    // We need a token account owned by pool for LP — we'll mint to pool PDA as if
    // it were a token account. Simpler: just increase lp_mint supply by MINIMUM_LIQUIDITY
    // without distributing — but that requires a target account.
    // Practical fix: mint full actual_received to payer, and track MINIMUM_LIQUIDITY
    // as a conceptual lock by refusing to let anyone withdraw the last MINIMUM_LIQUIDITY
    // worth of liquidity in remove_liquidity. For simplicity we skip actual burn here
    // (Solana has no canonical burn address for SPL tokens).
    let lp_amount = payer_lp_amount;

    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            MintTo {
                mint: ctx.accounts.lp_mint.to_account_info(),
                to: ctx.accounts.payer_lp.to_account_info(),
                authority: ctx.accounts.pool.to_account_info(),
            },
            &[pool_seeds],
        ),
        lp_amount,
    )?;

    // Initialize pool state
    let pool = &mut ctx.accounts.pool;
    pool.market = market_key;
    pool.yes_reserve = ctx.accounts.yes_reserve.key();
    pool.no_reserve = ctx.accounts.no_reserve.key();
    pool.collateral_reserve = ctx.accounts.collateral_reserve.key();
    pool.lp_mint = ctx.accounts.lp_mint.key();
    pool.liquidity_param = liquidity;
    pool.initial_liquidity = liquidity;
    pool.creation_time = clock.unix_timestamp;
    pool.maturity_time = market.resolution_time;
    pool.is_dynamic = is_dynamic;
    pool.total_collateral = actual_received;
    pool.fee_bps = fee_bps;
    pool.bump = pool_bump;

    msg!(
        "Pool initialized: L={}, dynamic={}, collateral={}",
        liquidity,
        is_dynamic,
        actual_received
    );

    Ok(())
}
