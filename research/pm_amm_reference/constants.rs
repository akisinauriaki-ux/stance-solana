/// Fixed-point scale: 10^12 (12 decimal places of precision)
pub const SCALE: u128 = 1_000_000_000_000;
pub const SCALE_U64: u64 = 1_000_000_000_000;
pub const SCALE_I128: i128 = 1_000_000_000_000;

/// Half scale for rounding
pub const HALF_SCALE: u128 = SCALE / 2;

/// 1/sqrt(2*pi) scaled by SCALE — used in PDF computation
/// 1/sqrt(2*pi) ≈ 0.398942280401
pub const INV_SQRT_2PI: u128 = 398_942_280_401;

/// sqrt(2) scaled by SCALE
/// sqrt(2) ≈ 1.414213562373
pub const SQRT2: u128 = 1_414_213_562_373;

/// Maximum absolute input for CDF/PDF (beyond this, CDF ≈ 0 or 1)
pub const MAX_ABS_INPUT: i128 = 8 * SCALE_I128;

/// Newton-Raphson max iterations for swap computation
pub const NEWTON_MAX_ITER: u32 = 12;

/// Newton-Raphson convergence tolerance (in scaled units)
pub const NEWTON_TOLERANCE: u128 = 1_000; // 10^-9 precision

/// PDA seeds
pub const REGISTRY_SEED: &[u8] = b"registry";
pub const VAULT_SEED: &[u8] = b"vault";
pub const COMMITTER_SEED: &[u8] = b"committer";
pub const MARKET_SEED: &[u8] = b"market";
pub const POOL_SEED: &[u8] = b"pool";
pub const LP_MINT_SEED: &[u8] = b"lp_mint";
pub const YES_MINT_SEED: &[u8] = b"yes_mint";
pub const NO_MINT_SEED: &[u8] = b"no_mint";

/// Token decimals for outcome tokens and LP tokens
pub const TOKEN_DECIMALS: u8 = 6;

/// Minimum liquidity locked on pool init (prevents rounding attacks)
pub const MINIMUM_LIQUIDITY: u64 = 1_000;

/// Default fee in basis points (0 = no fee, as per the paper)
pub const DEFAULT_FEE_BPS: u16 = 0;

/// Maximum fee in basis points
pub const MAX_FEE_BPS: u16 = 1000; // 10%
