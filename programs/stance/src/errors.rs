use anchor_lang::prelude::*;

#[error_code]
pub enum StanceError {
    #[msg("Timestamps must satisfy now < gicot_ts < pm_amm.resolution_time < settlement_ts")]
    InvalidTimestamps,
    #[msg("Spot anchor and all 3-tier YES/NO strikes must be strictly positive")]
    InvalidStrike,
    #[msg("Strikes cannot be mutated after user deposits are locked in the vault")]
    DepositsAlreadyLocked,
    #[msg("Collateral mint must have 6 decimals (micro-USDC)")]
    InvalidCollateralDecimals,
    #[msg("Token account mint does not match market collateral mint")]
    InvalidCollateralMint,
    #[msg("Account is not owned by the canonical EwanSpark/pmAMM program")]
    InvalidPmAmmOwner,
    #[msg("Account 8-byte Anchor discriminator does not match pm-AMM schema")]
    InvalidPmAmmDiscriminator,
    #[msg("Malformed pm-AMM account data or Pool-to-Market pubkey mismatch")]
    InvalidPmAmmData,
    #[msg("Cannot initialize Stance vault on an already-resolved pm-AMM market")]
    PmAmmAlreadyResolved,
    #[msg("pm-AMM market has not finalized resolution (resolved && outcome_set)")]
    PmAmmNotResolved,
    #[msg("GICOT cutoff timestamp has already passed")]
    GicotPassed,
    #[msg("Resolution cannot be synced before GICOT cutoff")]
    BeforeGicot,
    #[msg("Market cannot settle before settlement_ts")]
    BeforeSettlementTime,
    #[msg("Settlement window has elapsed; call expire_market for 100% principal refund")]
    SettlementWindowExpired,
    #[msg("Active tier strike does not match expected strike (front-run protection)")]
    StrikeSlippageMismatch,
    #[msg("Emergency refund grace window has not elapsed yet")]
    BeforeExpiryGrace,
    #[msg("Expiry grace window must be within [300s, 2_592_000s]")]
    InvalidGraceWindow,
    #[msg("Deposit amount must be strictly positive")]
    InvalidDeposit,
    #[msg("Vault balance delta did not match deposit amount (fee-on-transfer unsupported)")]
    DepositBalanceMismatch,
    #[msg("Must arm YES branch, NO branch, or both (Dual Stance)")]
    NoBranchArmed,
    #[msg("Strike tier index must be 0 (Safe), 1 (Fair), or 2 (Aggressive)")]
    InvalidTier,
    #[msg("Leverage must be between 10_000 bps (1x) and 50_000 bps (5x)")]
    InvalidLeverage,
    #[msg("Operation is not permitted in the current market phase")]
    InvalidPhase,
    #[msg("Ticket payout has already been claimed")]
    AlreadyClaimed,
    #[msg("Settlement price must be strictly positive")]
    InvalidSettlementPrice,
    #[msg("Pyth feed ID must be non-zero")]
    InvalidPythFeed,
    #[msg("Account is not owned by the canonical Pyth Receiver program")]
    InvalidPythOwner,
    #[msg("Account discriminator does not match Pyth PriceUpdateV2")]
    InvalidPythDiscriminator,
    #[msg("Malformed Pyth PriceUpdateV2 account data or unsupported exponent")]
    InvalidPythData,
    #[msg("Pyth price update must have VerificationLevel::Full")]
    PythNotFullyVerified,
    #[msg("Pyth PriceUpdateV2 feed_id does not match market pyth_feed_id")]
    PythFeedMismatch,
    #[msg("Pyth price confidence interval exceeds 200 bps (2.00%) limit")]
    PythConfidenceTooWide,
    #[msg("Pyth price update is stale or predates settlement window")]
    PythPriceStale,
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Checked integer arithmetic overflow or underflow")]
    MathOverflow,
}
