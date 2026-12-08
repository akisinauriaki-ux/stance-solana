# Stance — Hackathon Submission Pack (`https://hackathons.solana.com`)

> **Tracks:** Solana Foundation Main Track (\$50,000) + **`$PREDICT Spark` pm-AMM Sponsor Bounty** (\$1,000)  
> **Hard Cutoff:** Wed Dec 9, `01:00` Tbilisi (`2026-12-08T21:00:00Z`) · **Target Submit:** Tue Dec 8, `19:00` Tbilisi

---

## Copy-Paste Portal Fields

- **Project Name:** `Stance — Offense / Defense Event-Contingent Perps`
- **One-Line Tagline:** `Lock one USDC deposit across mutually exclusive YES & NO event-contingent perps powered zero-CPI by live EwanSpark/pmAMM and Pyth — 0% pre-news liquidation, 2× capital reuse, 100% dead-branch auto-refund.`
- **Live App URL:** `https://akisinauriaki-ux.github.io/stance-solana/`
- **GitHub Repository:** `https://github.com/akisinauriaki-ux/stance-solana`
- **Solana Devnet Program ID:** `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5` ([Solana Explorer](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet))
- **Demo Video URL:** `https://youtu.be/vCgLvKdmvjI` (`< 3 min`, 1080p with synchronized burned-in subtitles + `.vtt`)

---

## Project Description (Main Track)

**Problem:** Before binary macro or crypto catalysts (FOMC rate decisions, CPI prints, ETF approvals), traders face a broken trilemma:
1. Open a standard 5× Solana perp early → a fake `-16%` rumor wick liquidates you *before* the real news drops.
2. Wait for the headline → bots gap the market before your order lands.
3. Buy a binary prediction market share → upside is capped at `$1`, missing the leveraged spot move.

**Solution:** **Stance** is an event-contingent perpetual vault on Solana composed zero-CPI with live **`EwanSpark/pmAMM`** (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) and settled permissionlessly via **Pyth `PriceUpdateV2`** (`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`):
- **0% Pre-News Drawdown:** Positions remain dormant until `pm-AMM` resolves on-chain — pre-news rumor wicks cannot liquidate you.
- **2× Capital Reuse (Dual Stance):** Because `YES` and `NO` are mutually exclusive, a single USDC deposit arms both an Offense (`YES` leveraged long) and Defense (`NO` capped crash-shield short) plan simultaneously with 100% mathematical solvency.
- **100% Dead-Branch Auto-Refund & Liveness Escape Hatch:** Unactivated branches refund 100% automatically. Because live Devnet inspection revealed 224/266 historical `pm-AMM` markets stalled unresolved past expiry, Stance also includes permissionless `expire_market` (`ExpiredRefund`) unlocking 100% principal refunds after the grace window.
- **Zero Bad Debt (`$0.000000`):** Clamped `u128` conservation math (`mul_div_floor` outflows / `mul_div_ceil` debits), O(1) internal risk pools immune to SPL donation attacks, strict Pyth confidence (`<= 200 bps`) & settlement window verification, and `expected_strike_e6` front-run protection.

**Live Devnet Proof Highlights (`docs/DEVNET_DEPLOYMENTS.md`):**
- **Market A (`pm-AMM #296`):** 4 wallets (`Alice` `$300` Dual, `Bob` `$200` Short, `Carol` `$150` Dead-Branch NO, `Dave` `$100` pre-GICOT disarm) → settled permissionlessly via live Pyth `SOL/USD` (`$62.641145`) → **`$650.000000` deposited / `$650.000000` claimed (`$0.000000` dust)** + `Carol` `$150.000000` dead-branch refund + 3 on-chain adversarial rejections (`StrikeSlippageMismatch`, `GicotPassed`, `AccountNotInitialized`).
- **Market B (`pm-AMM #294`):** Never resolved → permissionless `expire_market` → `Erin` refunded **`$50.000000` / `$50.000000`**.
- **Live Open 3rd-Party Vaults:** Bound zero-CPI to live `EwanSpark/pmAMM` FOMC (`AijAsj7...QdMP`, `$200` open TVL) and US CPI (`6gTcMa...H1EJ`, `$100` open TVL).

---

## `$PREDICT Spark` pm-AMM Sponsor Bounty Write-Up

Why Stance requires **`EwanSpark/pmAMM`** (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) instead of a constant-product AMM:
1. **Gaussian Invariant & Smooth Conditional Pricing:** Constant-product (`x·y=k`) prediction markets suffer exploding LVR and thin-book jumps as `p → 0` or `1`. `EwanSpark/pmAMM`'s Gaussian invariant `P(YES) = Φ((y - x) / L_eff(t))` with dynamic liquidity decay `L_eff(t) = L_0 · sqrt((T - t) / (T - t_0))` provides smooth, low-slippage implied odds that directly feed Stance's 3-tier no-arbitrage conditional forward solver (`p·F_YES + (1-p)·F_NO = S_0`).
2. **Real Devnet On-Chain Activity:** Stance executed real multi-wallet `create_market`, `initialize_pool`, `resolve_market`, zero-CPI Borsh `Market`+`Pool` reads (`programs/stance/src/pm_amm_reader.rs`), and bound live open Stance vaults directly to third-party Devnet `pm-AMM` markets (`F1o6PW...ygS`, `9SfdmF...XjML`).
3. **Exact `10^18` Raw-Liquidity Scaling Verified Live:** Our Go engine (`engine/pmamm/pmamm.go`) decodes live `pm-AMM` pools using `EwanSpark/pmAMM`'s exact `fixed_point::to_scaled(raw_collateral_u64)` scaling (`89.76%` FOMC / `90.53%` US CPI verified live on Devnet) and passes `FuzzDecodeMarket` / `FuzzDecodePool` + `go test -race` with `0` `gosec` findings.

---

## Pre-Submission Incognito Verification Checklist

- [x] Live GitHub Pages URL (`https://akisinauriaki-ux.github.io/stance-solana/`) verified HTTP 200 with `0` console errors and live Devnet telemetry
- [x] Public GitHub repo (`https://github.com/akisinauriaki-ux/stance-solana`) synced with `main` + `gh-pages`, clean `.gitignore`, MIT `LICENSE`
- [x] Solana Devnet Program `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5` upgraded & verified with 24+ confirmed multi-wallet TXs in `docs/DEVNET_DEPLOYMENTS.md`
- [x] Rust (`9/9` tests, `0` Clippy warnings), Go (`5/5` `-race`, `0` gosec, `0` staticcheck, 10k-run proof, fuzzers), Frontend (`tsc` + `vite build`) all green
- [x] Upload `< 3 min` `Stance_Demo_Final.mp4` (`https://youtu.be/vCgLvKdmvjI`) & paste URL on `https://hackathons.solana.com` before Tue Dec 8 `19:00` Tbilisi
