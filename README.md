# Stance — Offense / Defense Event-Contingent Perps on Solana

> **Unlike standard Solana perps that liquidate you on fake pre-news rumors, Stance locks one USDC deposit across mutually exclusive `YES` and `NO` event branches powered zero-CPI by live `EwanSpark/pmAMM` and settled permissionlessly by Pyth `PriceUpdateV2` — 0% pre-news drawdown, 2× capital reuse, and 100% auto-refund on the dead branch.**

[![Live Demo](https://img.shields.io/badge/Live_Cockpit-GitHub_Pages-14b8a6?style=for-the-badge)](https://akisinauriaki-ux.github.io/stance-solana/)
[![Demo Video](https://img.shields.io/badge/Demo_Video-YouTube_(2:55)-ef4444?style=for-the-badge)](https://youtu.be/vCgLvKdmvjI)
[![Devnet Program](https://img.shields.io/badge/Solana_Devnet-7kJ7B9Z...jED5-3b82f6?style=for-the-badge)](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet)
[![Bad Debt](https://img.shields.io/badge/Max_Vault_Bad_Debt-$0.000000-10b981?style=for-the-badge)](docs/DEVNET_DEPLOYMENTS.md)

- **Live Hosted Cockpit:** https://akisinauriaki-ux.github.io/stance-solana/
- **Demo Video (< 3 min):** https://youtu.be/vCgLvKdmvjI
- **Solana Devnet Program (`sBPF v3`):** [`7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5`](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet) (Slot `530208042`)
- **Live `EwanSpark/pmAMM` Integration:** [`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`](https://explorer.solana.com/address/EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV?cluster=devnet)
- **Live Pyth Receiver Settlement:** [`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`](https://explorer.solana.com/address/rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ?cluster=devnet)
- **Full Verified Devnet TX Manifest:** [docs/DEVNET_DEPLOYMENTS.md](docs/DEVNET_DEPLOYMENTS.md) · [docs/devnet_e2e_proof.json](docs/devnet_e2e_proof.json)

![Stance Single-Screen Cockpit — -16% Pre-News Rumor Crash-Test](docs/crash_test_preview.png)

---

## The 10-Second Problem & Wedge

Before a major binary catalyst (FOMC rate decision, CPI print, SOL ETF approval), traders face a broken trilemma:
1. **Open a standard Solana perp early** → get wicked out and **liquidated by a fake rumor candle before the news even drops** (at `5×` with `4%` MMR, a `-16%` wick wipes `100%` of margin).
2. **Wait for the news** → get front-run by bots after the **instant gap candle**.
3. **Buy a binary prediction market share** → collect a capped binary payout and miss the **leveraged spot move**.

**Stance** eliminates pre-news whipsaw completely. You lock **one USDC deposit** before the **GICOT cutoff** and pick your **Stance**:
- **Offense (`IF YES → 2×–5× Long`):** Sleeps dormant with **0% pre-news drawdown** until `EwanSpark/pmAMM` resolves `YES`. If `NO`, your deposit refunds **100% automatically**.
- **Defense (`IF NO → Capped Crash-Shield Short`):** Activates **only if `NO` hits**, capping your max loss strictly to your locked deposit with zero margin calls. If `YES`, **100% auto-refund**.
- **Dual Stance (1-Deposit 2× Reuse):** Because `YES` and `NO` are mutually exclusive, **one** USDC deposit arms **both** branches simultaneously — **2× capital efficiency, mathematically 100% solvent**.

---

## Verified Live Solana Devnet Proofs (Real Multi-Wallet TXs)

Every core lifecycle — including adversarial rejections, permissionless live Pyth `SOL/USD` settlement, 100% dead-branch refund, and the permissionless emergency expiry escape hatch — is confirmed on **Solana Devnet**:

| Live Devnet Proof | Result | Verified Solana Explorer TX |
| :--- | :--- | :--- |
| **Market A — Full Multi-Wallet Lifecycle (`pm-AMM #296`)** | `Alice` Dual `$300` (`$234.172200`) + `Bob` Short `$200` (`$265.827800`) + `Carol` Dead-Branch NO `$150` (`$150.000000`) = **`$650.000000` in / `$650.000000` out (`$0.000000` dust)** | Pyth Settle [`KUwiRn…1LyEFV`](https://explorer.solana.com/tx/KUwiRnp2c1S6YnZJeL8edmYzGdAcgB6SvjhZwJmTPgc7dQ5XD5NEzyZgBEaALxKKZoys3eqswXy8boiH11LyEFV?cluster=devnet) · Sync [`2fLQax…Z5ZPs`](https://explorer.solana.com/tx/2fLQax1efWwxB5ACaE2gG33WufnCDLcFJG3RwFgH27ZceeU7obqaTEAERUkXXYhrBzXA9iF2RJ3PrjJTnTFZ5ZPs?cluster=devnet) |
| **Dead-Branch 100% Auto-Refund (Carol)** | Event resolved `YES`; Carol armed `NO` → **`$150.000000` refunded** + position PDA rent closed | [`3UR81j…sJd9nD`](https://explorer.solana.com/tx/3UR81jLGVPTXw7nDn242XwHVpxJY8GBrQFp7gBtppbp2Ct3pdBAWgnT3ytxZnH7fE8uz2qDFYM8EYNDPLWsJd9nD?cluster=devnet) |
| **Pre-GICOT Disarm (Dave)** | Armed `$100`, disarmed pre-cutoff → **100% refund + rent closed** | [`3J7a18…ZVigNW`](https://explorer.solana.com/tx/3J7a189UycAgynLLfxF69mGVG5GPnykK8AG7s2q3zFgsAKXCG8XYDiKSzvUTojv61WierPs5gXQo4ei2e5ZVigNW?cluster=devnet) |
| **Market B — Liveness Escape Hatch (`pm-AMM #294`)** | Upstream `pm-AMM` never resolved → permissionless `expire_market` by Dave → Erin refunded **`$50.000000` / `$50.000000`** | Expire [`3Quo3Q…TFQ2KQ`](https://explorer.solana.com/tx/3Quo3QmLCefpfgmrCt9tFqkvo8Tir32WEPwz3EDt36swQA9bMdgfi45UbHPyY3eZWSuku4HBJcmYAKvVXVTFQ2KQ?cluster=devnet) · Claim [`4ABuJE…gt8TdE`](https://explorer.solana.com/tx/4ABuJEU3tKA3ALNGx3knrkHB7vKVMb3vfhLbirM5U9q9WWLXMvDr7tyX6GF7XFUTzsJNdpK3KpCRaBvjogt8TdE?cluster=devnet) |
| **Live Open 3rd-Party FOMC Vault** | Bound zero-CPI to `EwanSpark/pmAMM` `F1o6PW…ygS` (`$200` live open TVL: Alice `$120` Dual + Bob `$80` Short) | Vault [`AijAsj7…26QdMP`](https://explorer.solana.com/address/AijAsj7EbEpwrPoY3WfNMpo1wVH4mMgCrGd6jw26QdMP?cluster=devnet) · Dual Arm [`512BPp…7ANexD`](https://explorer.solana.com/tx/512BPpqWnHizRGn4pbVrxQRwxF8n9mRSYfByV7gsr3d2p7G4gYWwGM9KmBTuCJMnDW4tSM48aSLK9GTb947ANexD?cluster=devnet) |
| **Live Open 3rd-Party US CPI Vault** | Bound zero-CPI to `EwanSpark/pmAMM` `9SfdmF…XjML` (`$100` live open TVL: Carol `$100` NO Long) | Vault [`6gTcMaP…U5H1EJ`](https://explorer.solana.com/address/6gTcMaPzf37UzkeQNe3Jrn1uNNzy6UWCwR7prYU5H1EJ?cluster=devnet) · Arm [`z79bzC…K7FwB`](https://explorer.solana.com/tx/z79bzCh1DWffKYhfF9VFRS731ENbbLnJ8rnFEayFGyBqToHL7AnNQNHRnqa5tQFVBLrFBNAsS4Fyr1LicdK7FwB?cluster=devnet) |
| **Live On-Chain Attack Rejections** | Stale strike front-run (`StrikeSlippageMismatch`), post-GICOT sniper (`GicotPassed`), double claim (`AccountNotInitialized`) | Verified in [devnet_e2e_proof.json](docs/devnet_e2e_proof.json) |

---

## Why `EwanSpark/pmAMM` (`$PREDICT Spark` Bounty Rationale)

Standard constant-product AMMs (`x·y=k`) suffer massive LVR near binary event resolution as probabilities swing toward `0` or `1`, causing toxic slippage and noisy conditional pricing. **`EwanSpark/pmAMM`** implements Paradigm's Gaussian prediction market invariant `P(YES) = Φ((y - x) / L_eff(t))` with dynamic time-decaying liquidity `L_eff(t) = L_0 · sqrt((T - t) / (T - t_0))`, producing smooth, continuous implied probabilities right up to cutoff.

Stance composes with `EwanSpark/pmAMM` across all 3 layers:
1. **On-Chain Zero-CPI Borsh Reader ([pm_amm_reader.rs](programs/stance/src/pm_amm_reader.rs)):** Verifies `owner == EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`, 8-byte Anchor discriminators for `Market` (`[219,190,213,55,0,227,198,154]`) and `Pool` (`[241,154,109,4,17,177,109,188]`), strict `0|1` boolean encoding, and `pool.market == market`, reading `resolution_time`, `resolved`, `winning_outcome`, and `outcome_set` directly with zero fragile CPI coupling.
2. **Go Live Gaussian Probability & No-Arb Strike Engine ([engine/pmamm](engine/pmamm/pmamm.go), [engine/pricing](engine/pricing/strikes.go)):** Decodes live Devnet `pm-AMM` pools using `EwanSpark/pmAMM`'s exact `SCALE * 10^6` (`10^18`) raw-collateral liquidity convention (`89.76%` FOMC / `90.53%` US CPI live verified) and computes Alvin Roth's 3-tier conditional forward strikes satisfying `p · F_YES + (1 - p) · F_NO = S_0` to `<= 1` micro-USDC.
3. **Production Liveness Finding Built Into Protocol:** Direct Devnet inspection revealed **224 / 266** historical `pm-AMM` markets remained unresolved past expiry. Stance therefore adds permissionless `expire_market` (`MarketPhase::ExpiredRefund`) so user USDC can never freeze if an upstream market stalls.

---

## Architecture (3-Layer Hybrid Stack)

```mermaid
flowchart LR
    PM["EwanSpark/pmAMM (Devnet)<br/>EvWE8...75yV"] -->|"Zero-CPI Borsh read"| ST["Stance Anchor Vault (Rust)<br/>7kJ7B...jED5"]
    PYTH["Pyth PriceUpdateV2 (Devnet)<br/>rec5E...LtFJ"] -->|"Permissionless oracle settle"| ST
    PM -->|"Cached 15s poller + circuit breaker"| GO["Go Pricing & REST API<br/>engine/cmd/server"]
    PYTH -->|"SOL/USD & BTC/USD"| GO
    GO -->|"REST + Strikes + Crash-Test"| UI["Single-Screen Cockpit (React/TS)<br/>GitHub Pages"]
    ST -->|"1-RPC getMultipleAccounts + Wallet Sign"| UI
```

| Layer | Directory | Highlights & Verification |
| :--- | :--- | :--- |
| **1. On-Chain Vault** | `programs/stance/` | Rust / Anchor `0.31.1`, `1,266` LOC, `0` `unsafe`, `0` `.unwrap()`, `0` floats, `0` own Clippy warnings, `overflow-checks = true`, `9/9` unit + 2,500-run fuzz tests passing |
| **2. Pricing & Live API** | `engine/` | Zero-external-dep Go `1.26`, strict bool & `NaN`/`Inf` guards, per-IP token-bucket rate limiter with eviction, circuit breaker, graceful shutdown, `5/5` packages passing `go test -race`, `0` `gosec`, `0` `staticcheck`, 10,000-run conservation proof, `FuzzDecodeMarket` + `FuzzDecodePool` |
| **3. Single-Screen Cockpit** | `app/` | React 19 + TypeScript + Vite, 100% `BigInt` micro-USDC math, `<ErrorBoundary>`, `AbortController` + `syncSeqRef` race guard, 1-RPC `getMultipleAccounts` (zero `getProgramAccounts` storms), lazy Phantom/Solflare `arm_stance` TX builder, colorblind-safe SVG curve, fits 100% above `1440×810` fold |

---

## Quickstart & Reproducible Verification

```bash
# 1. Run Go 10,000-run conservation suite, race detector, and fuzzers
cd engine
go test -race -count=1 ./...
go test -fuzz=FuzzDecodeMarket -fuzztime=3s ./pmamm
go run ./cmd/server -addr :8080

# 2. Run Rust unit + conservation fuzz tests (inside WSL2 / Linux with Rust toolchain)
cargo test --manifest-path programs/stance/Cargo.toml

# 3. Run React cockpit locally
cd app
npm install && npm run dev
```

---

## Key Protocol Invariants

1. **Zero Pre-Event Liquidation:** Spot volatility before `pm-AMM` resolution causes `0.00%` drawdown on armed Stance tickets.
2. **Strict Micro-USDC Conservation (`$0.000000` Bad Debt):** `mul_div_floor` for winner outflows, `mul_div_ceil` for loser debits, O(1) internal risk pools immune to SPL donation attacks, enforced `total_vault_claimed <= total_vault_deposited`.
3. **No-Arbitrage Conditional Strikes:** `p(t) · F_YES + (1 - p(t)) · F_NO = S_0` across *Safe (`10%`)*, *Fair (`18%`)*, and *Aggressive (`28%`)* tiers.
4. **Anti-Front-Run & Anti-Rug Locks:** `update_strikes` reverts once `total_vault_deposited > 0`; `arm_stance` enforces exact `expected_yes_strike_e6` / `expected_no_strike_e6`; `gicot_ts < resolution_ts < settlement_ts`.
5. **Permissionless Settlement & Liveness Escape Hatch:** Zero admin price key (`PriceUpdateV2` Full verification, `conf <= 200 bps`, strict `[settlement_ts, settlement_ts + grace]` window) partitioned cleanly with permissionless `expire_market` 100% principal refunds.

## License

MIT — see [LICENSE](LICENSE).
