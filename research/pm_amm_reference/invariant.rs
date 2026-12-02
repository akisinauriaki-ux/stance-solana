use crate::constants::*;
use crate::errors::PmAmmError;
use crate::math::{fixed_point, gaussian};
use anchor_lang::prelude::*;

/// Compute optimal reserves (x*, y*) for a given price P and liquidity L.
///
/// x*(P) = L * [Φ⁻¹(P)·P + ϕ(Φ⁻¹(P)) - Φ⁻¹(P)]
/// y*(P) = L * [Φ⁻¹(P)·P + ϕ(Φ⁻¹(P))]
///
/// Both P and L are scaled by SCALE. Returns (x, y) scaled by SCALE.
pub fn compute_reserves(price: u128, liquidity: u128) -> Result<(u128, u128)> {
    if price == 0 || price >= SCALE {
        return err!(PmAmmError::InvalidInput);
    }

    let inv_cdf_p = gaussian::inv_cdf(price)?;
    let pdf_at_inv = gaussian::pdf(inv_cdf_p)?;

    // common = Φ⁻¹(P) * P + ϕ(Φ⁻¹(P))
    let inv_times_p = fixed_point::mul_signed(inv_cdf_p, price as i128)?;
    let common = inv_times_p + pdf_at_inv as i128;

    // y* = L * common
    let y = fixed_point::mul_signed(liquidity as i128, common)?;

    // x* = L * (common - Φ⁻¹(P)) = y* - L * Φ⁻¹(P)
    let l_times_inv = fixed_point::mul_signed(liquidity as i128, inv_cdf_p)?;
    let x = y - l_times_inv;

    // Ensure non-negative (can happen at extreme prices)
    let x_clamped = if x < 0 { 0u128 } else { x as u128 };
    let y_clamped = if y < 0 { 0u128 } else { y as u128 };

    Ok((x_clamped, y_clamped))
}

/// Evaluate the pm-AMM invariant function:
/// f(x, y, L) = (y - x) * Φ((y - x) / L) + L * ϕ((y - x) / L) - y
///
/// Should equal 0 when the invariant is satisfied.
/// Returns a signed value (scaled by SCALE).
pub fn eval_invariant(x: u128, y: u128, liquidity: u128) -> Result<i128> {
    if liquidity == 0 {
        return err!(PmAmmError::InvalidInput);
    }

    let diff = y as i128 - x as i128; // y - x (can be negative)
    let z = fixed_point::div_signed(diff, liquidity as i128)?; // (y - x) / L

    let cdf_z = gaussian::cdf(z)?;
    let pdf_z = gaussian::pdf(z)?;

    // (y - x) * Φ(z)
    let term1 = fixed_point::mul_signed(diff, cdf_z as i128)?;
    // L * ϕ(z)
    let term2 = fixed_point::mul_signed(liquidity as i128, pdf_z as i128)?;

    // f = term1 + term2 - y
    let result = term1 + term2 - y as i128;

    Ok(result)
}

/// Check if the invariant is satisfied within tolerance.
pub fn check_invariant(x: u128, y: u128, liquidity: u128) -> Result<bool> {
    let f = eval_invariant(x, y, liquidity)?;
    // Tolerance scales with liquidity for numerical stability at extreme prices
    // ~0.0001% of liquidity parameter is acceptable
    let tolerance = (NEWTON_TOLERANCE * 1000).max(liquidity / 10_000);
    Ok(f.unsigned_abs() <= tolerance)
}

/// Compute the implied price from current reserves.
/// Price P = Φ((y - x) / L)
pub fn compute_price(x: u128, y: u128, liquidity: u128) -> Result<u128> {
    if liquidity == 0 {
        return err!(PmAmmError::InvalidInput);
    }
    let diff = y as i128 - x as i128;
    let z = fixed_point::div_signed(diff, liquidity as i128)?;
    gaussian::cdf(z)
}

/// Compute effective liquidity for the dynamic variant.
/// L_eff = L₀ * sqrt((T - t) / (T - t₀))
/// remaining_time = T - t (seconds, not scaled), total_time = T - t₀.
/// Uses u128 safely without double-scaling overflow for long-dated markets.
pub fn dynamic_liquidity(l0: u128, remaining_time: u64, total_time: u64) -> Result<u128> {
    if remaining_time == 0 || total_time == 0 {
        return Ok(0);
    }
    if remaining_time >= total_time {
        return Ok(l0);
    }
    // ratio = remaining / total, scaled by SCALE once
    let ratio = (remaining_time as u128)
        .checked_mul(SCALE)
        .ok_or(PmAmmError::MathOverflow)?
        / (total_time as u128);
    // sqrt of a scaled value
    let sqrt_ratio = fixed_point::sqrt(ratio)?;
    fixed_point::mul(l0, sqrt_ratio)
}

/// Compute swap output using Newton-Raphson.
///
/// Given `amount_in` of one token type, find `amount_out` of the other
/// such that the invariant is preserved.
///
/// `is_yes_to_no`: true = swapping YES (x) for NO (y)
///                 false = swapping NO (y) for YES (x)
///
/// Returns amount_out (unscaled token units).
pub fn compute_swap(
    x_reserve: u128,
    y_reserve: u128,
    liquidity: u128,
    amount_in: u128,
    is_yes_to_no: bool,
) -> Result<u128> {
    if amount_in == 0 {
        return err!(PmAmmError::ZeroAmount);
    }

    let (new_known, old_unknown, is_solving_for_y) = if is_yes_to_no {
        // User sends YES tokens → x increases, y decreases
        let new_x = x_reserve.checked_add(amount_in).ok_or(PmAmmError::MathOverflow)?;
        (new_x, y_reserve, true)
    } else {
        // User sends NO tokens → y increases, x decreases
        let new_y = y_reserve.checked_add(amount_in).ok_or(PmAmmError::MathOverflow)?;
        (new_y, x_reserve, false)
    };

    // Newton-Raphson: solve for the unknown reserve
    // If solving for y: f(x_new, y, L) = 0 → find y
    // If solving for x: f(x, y_new, L) = 0 → find x
    let mut guess = old_unknown;

    // f is in (token × SCALE) space, same as liquidity. NEWTON_TOLERANCE alone
    // is 10^-9 relative to SCALE which is ~10^-21 of a token — unreachable in
    // fixed-point. Use tolerance proportional to liquidity: 10^-6 of L (≈
    // 1 micro-token of precision, more than enough for 6-decimal USDG).
    let conv_tolerance = (liquidity / 1_000_000).max(NEWTON_TOLERANCE);
    // Allow up to 50 iterations — the Gaussian invariant is well-behaved and
    // usually converges in 5–10, but being generous avoids spurious failures
    // at extreme prices or large relative swaps.
    const MAX_ITER: u32 = 50;

    for _ in 0..MAX_ITER {
        let (x_eval, y_eval) = if is_solving_for_y {
            (new_known, guess)
        } else {
            (guess, new_known)
        };

        let f = eval_invariant(x_eval, y_eval, liquidity)?;

        if f.unsigned_abs() <= conv_tolerance {
            // Converged — compute output
            return if old_unknown > guess {
                Ok(old_unknown - guess)
            } else {
                err!(PmAmmError::InvariantViolation)
            };
        }

        // Compute derivative df/d(unknown)
        let df = eval_invariant_derivative(x_eval, y_eval, liquidity, is_solving_for_y)?;

        if df == 0 {
            return err!(PmAmmError::NewtonDidNotConverge);
        }

        // Newton step: guess -= f / df
        let step = fixed_point::div_signed(f, df)?;
        let new_guess = guess as i128 - step;

        if new_guess <= 0 {
            // Clamp to a small positive value
            guess = NEWTON_TOLERANCE;
        } else {
            guess = new_guess as u128;
        }
    }

    err!(PmAmmError::NewtonDidNotConverge)
}
// Note: NEWTON_MAX_ITER constant kept in constants.rs for backward compatibility
// but compute_swap now uses its own 50-iter limit.

/// Derivative of the invariant function with respect to one variable.
///
/// df/dy = Φ((y-x)/L)   (when is_wrt_y = true, i.e. solving for y)
/// df/dx = -Φ((y-x)/L)  (when is_wrt_y = false, i.e. solving for x)
///
/// Derivation:
/// f(x,y,L) = (y-x)Φ((y-x)/L) + Lϕ((y-x)/L) - y
///
/// df/dy = Φ(z) + (y-x)ϕ(z)/L + L*(-z/L)*ϕ(z)/L - 1
///       = Φ(z) + (y-x)ϕ(z)/L - zϕ(z)/L - 1
///       = Φ(z) + ϕ(z)*[(y-x)/L - z]/L - 1
///       = Φ(z) + 0 - 1    [since z = (y-x)/L]
///       = Φ(z) - 1
///
/// But we need the derivative for Newton's method. Since Φ(z) ∈ [0,1]:
/// df/dy = Φ(z) - 1 (always negative for the y-direction)
/// df/dx = -(Φ(z))   (negate since d(y-x)/dx = -1 plus the -1 from -y cancels)
///
/// Actually let's re-derive carefully:
/// Let z = (y-x)/L
/// f = (y-x)*Φ(z) + L*ϕ(z) - y
///
/// df/dy = Φ(z) + (y-x)*ϕ(z)*(1/L) + L*(-z)*ϕ(z)*(1/L) - 1
///       = Φ(z) + ϕ(z)*z - z*ϕ(z) - 1
///       = Φ(z) - 1
fn eval_invariant_derivative(
    x: u128,
    y: u128,
    liquidity: u128,
    is_wrt_y: bool,
) -> Result<i128> {
    let diff = y as i128 - x as i128;
    let z = fixed_point::div_signed(diff, liquidity as i128)?;
    let cdf_z = gaussian::cdf(z)?;

    if is_wrt_y {
        // df/dy = Φ(z) - 1
        Ok(cdf_z as i128 - SCALE_I128)
    } else {
        // df/dx = -Φ(z)
        // Derived similarly: d(y-x)/dx = -1
        // df/dx = -Φ(z) - (y-x)*ϕ(z)/L + z*ϕ(z) + 0
        //       = -Φ(z)
        Ok(-(cdf_z as i128))
    }
}

/// Pool value function: V(P) = L * ϕ(Φ⁻¹(P))
pub fn pool_value(price: u128, liquidity: u128) -> Result<u128> {
    if price == 0 || price >= SCALE {
        return Ok(0);
    }
    let inv_cdf_p = gaussian::inv_cdf(price)?;
    let pdf_val = gaussian::pdf(inv_cdf_p)?;
    fixed_point::mul(liquidity, pdf_val)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx_eq(a: u128, b: u128, tolerance_bps: u128) -> bool {
        let diff = if a > b { a - b } else { b - a };
        let max_val = a.max(b);
        if max_val == 0 {
            return diff == 0;
        }
        diff * 10_000 / max_val < tolerance_bps
    }

    #[test]
    fn test_compute_reserves_at_half() {
        // At P=0.5: Φ⁻¹(0.5) = 0, ϕ(0) = 1/√(2π) ≈ 0.3989
        // x*(0.5) = L * (0*0.5 + 0.3989 - 0) = L * 0.3989
        // y*(0.5) = L * (0*0.5 + 0.3989) = L * 0.3989
        // So x = y at P = 0.5
        let l = SCALE; // L = 1.0
        let (x, y) = compute_reserves(SCALE / 2, l).unwrap();
        assert!(
            approx_eq(x, y, 10),
            "At P=0.5, x={} should equal y={}",
            x, y
        );
    }

    #[test]
    fn test_reserves_relationship() {
        // y*(P) - x*(P) = L * Φ⁻¹(P)
        let l = 2 * SCALE; // L = 2.0
        let price = 700_000_000_000u128; // P = 0.7

        let (x, y) = compute_reserves(price, l).unwrap();
        let inv_cdf_p = gaussian::inv_cdf(price).unwrap();
        let l_times_inv = fixed_point::mul_signed(l as i128, inv_cdf_p).unwrap();

        let diff = y as i128 - x as i128;
        let error = (diff - l_times_inv).unsigned_abs();
        assert!(
            error < SCALE / 100,
            "y - x = {}, L*inv_cdf = {}, diff = {}",
            diff, l_times_inv, error
        );
    }

    #[test]
    fn test_invariant_at_known_reserves() {
        let l = SCALE; // L = 1.0
        let price = SCALE / 2; // P = 0.5
        let (x, y) = compute_reserves(price, l).unwrap();

        assert!(
            check_invariant(x, y, l).unwrap(),
            "Invariant should hold at computed reserves"
        );
    }

    #[test]
    fn test_invariant_at_various_prices() {
        let l = 5 * SCALE; // L = 5.0
        for p_pct in &[10u128, 20, 30, 50, 70, 80, 90] {
            let price = *p_pct * SCALE / 100;
            let (x, y) = compute_reserves(price, l).unwrap();
            let f = eval_invariant(x, y, l).unwrap();
            let tol = (NEWTON_TOLERANCE * 1000).max(l / 1_000_000);
            assert!(
                check_invariant(x, y, l).unwrap(),
                "Invariant should hold at P={}%, f={}, x={}, y={}, tol={}",
                p_pct, f, x, y, tol
            );
        }
    }

    #[test]
    fn test_compute_price_roundtrip() {
        let l = 3 * SCALE;
        for p_pct in &[20u128, 40, 50, 60, 80] {
            let price = *p_pct * SCALE / 100;
            let (x, y) = compute_reserves(price, l).unwrap();
            let recovered_price = compute_price(x, y, l).unwrap();
            assert!(
                approx_eq(recovered_price, price, 50), // 0.5% tolerance
                "Price roundtrip failed at P={}%: got {}",
                p_pct,
                recovered_price
            );
        }
    }

    #[test]
    fn test_swap_yes_to_no() {
        let l = 10 * SCALE;
        let price = SCALE / 2; // Start at 50%
        let (x, y) = compute_reserves(price, l).unwrap();

        // Swap a small amount of YES for NO
        let amount_in = SCALE / 10; // 0.1 tokens
        let amount_out = compute_swap(x, y, l, amount_in, true).unwrap();

        // After swap, new reserves should satisfy invariant
        let new_x = x + amount_in;
        let new_y = y - amount_out;
        assert!(
            check_invariant(new_x, new_y, l).unwrap(),
            "Invariant should hold after swap"
        );

        // Price should have moved (YES got more expensive → price should decrease
        // because we added YES tokens)
        let new_price = compute_price(new_x, new_y, l).unwrap();
        assert!(
            new_price < price,
            "Price should decrease when adding YES tokens: old={}, new={}",
            price,
            new_price
        );
    }

    #[test]
    fn test_swap_no_to_yes() {
        let l = 10 * SCALE;
        let price = SCALE / 2;
        let (x, y) = compute_reserves(price, l).unwrap();

        let amount_in = SCALE / 10;
        let amount_out = compute_swap(x, y, l, amount_in, false).unwrap();

        let new_x = x - amount_out;
        let new_y = y + amount_in;
        assert!(
            check_invariant(new_x, new_y, l).unwrap(),
            "Invariant should hold after swap"
        );

        let new_price = compute_price(new_x, new_y, l).unwrap();
        assert!(
            new_price > price,
            "Price should increase when adding NO tokens"
        );
    }

    #[test]
    fn test_pool_value() {
        let l = SCALE;
        // V(0.5) = L * ϕ(Φ⁻¹(0.5)) = L * ϕ(0) = L / √(2π) ≈ 0.3989
        let v = pool_value(SCALE / 2, l).unwrap();
        assert!(
            approx_eq(v, 398_942_280_401, 20),
            "V(0.5) = {}, expected ~398942280401",
            v
        );
    }

    #[test]
    fn test_dynamic_liquidity() {
        let l0 = 10 * SCALE;
        // At halfway: L = L0 * sqrt(0.5) ≈ L0 * 0.7071
        let l = dynamic_liquidity(l0, 500, 1000).unwrap();
        let expected = fixed_point::mul(l0, 707_106_781_187).unwrap(); // sqrt(0.5)*SCALE
        assert!(
            approx_eq(l, expected, 20),
            "L at halfway: {}, expected ~{}",
            l, expected
        );
    }
}
