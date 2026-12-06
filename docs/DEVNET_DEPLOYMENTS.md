# Stance — Verified Solana Devnet Deployments & On-Chain Proofs

All transactions below were deployed and confirmed on **Solana Devnet** (`https://api.devnet.solana.com`).

## Core Program Deployment & Hardened Upgrade

| Artifact | Address / Signature | Explorer Link |
| :--- | :--- | :--- |
| **Stance Program ID** (`sBPF v3`, `360,848 B`) | `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5` | [Solana Explorer](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet) |
| **ProgramData Account** (`0.9296 SOL` rent) | `6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE` | [Solana Explorer](https://explorer.solana.com/address/6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE?cluster=devnet) |
| **Initial Deploy TX** (`Slot 530196795`) | `5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard` | [Solana Explorer TX](https://explorer.solana.com/tx/5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard?cluster=devnet) |
| **Hardened Upgrade TX #1 (Pyth Oracle + Emergency Refund)** (`Slot 530203615`) | `9a3xYE36okmCapYPKV8HrQ7V8jAbNAwftnhsEVwqiutf2KrKbTar5cQaMUCzDTwa6zEuHRRiaUw3jper5caZeno` | [Solana Explorer TX](https://explorer.solana.com/tx/9a3xYE36okmCapYPKV8HrQ7V8jAbNAwftnhsEVwqiutf2KrKbTar5cQaMUCzDTwa6zEuHRRiaUw3jper5caZeno?cluster=devnet) |
| **Rust Audit Upgrade TX #2 (Sealevel + Oracle Window + Strike Guard)** (`Slot 530208042`) | `2Dk1pot5UtogqKUGeRTz89zFuqdymndvo9yYLSdse46G8qPsT595E6KKkaRFqY55JJcY3DXpNPqkbCgXsUKyJhrf` | [Solana Explorer TX](https://explorer.solana.com/tx/2Dk1pot5UtogqKUGeRTz89zFuqdymndvo9yYLSdse46G8qPsT595E6KKkaRFqY55JJcY3DXpNPqkbCgXsUKyJhrf?cluster=devnet) |
| **Deployer / Upgrade Authority** | `5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D` | [Solana Explorer](https://explorer.solana.com/address/5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D?cluster=devnet) |
| **`stance.so` SHA-256 (`Flags: 0x3`)** | `dd0d31a88e40ba1cd4bcb836dd284629da32ec97bb83fb42b7e5efa6027ca962` | Verified via `readelf -h` + `sha256sum` |

## Verified Live Devnet External Dependencies

| Dependency | Program / Account | Notes |
| :--- | :--- | :--- |
| **`EwanSpark/pmAMM` Program** | `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` | Live Devnet (`266` `Market` + `257` `Pool` accounts verified byte-for-byte) |
| **Pyth Solana Receiver (`PriceUpdateV2`)** | `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` | Verified `VerificationLevel::Full`, `conf <= 200 bps`, `staleness <= 120s` |
| **Pyth Devnet `SOL/USD` Sponsored Feed** | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` | Feed ID `0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` |
| **Pyth Devnet `BTC/USD` Sponsored Feed** | `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` | Feed ID `0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43` |

## Security Hardening Applied in Slot `530208042` (Rust Audit Pass)

- **Strict Pyth Settlement Window (`pyth_reader.rs`, `lib.rs`):** Enforces `settlement_ts <= publish_time <= settlement_ts + expiry_grace_sec` and `now < settlement_ts + expiry_grace_sec` on `settle_market` (and `sync_resolution`). Eliminates both **pre-settlement price replay** (previously up to 120s early) and **post-expiry late price cherry-picking**, creating a clean zero-gap partition with `expire_market`.
- **First-Depositor Front-Run Protection (`state.rs`, `lib.rs`):** Added `expected_yes_strike_e6` and `expected_no_strike_e6` to `ArmParams` (`StrikeSlippageMismatch`) so authority can never front-run the first depositor's `arm_stance` transaction with `update_strikes`.
- **Timestamp Overflow Guard (`initialize_market`):** Verifies `settlement_ts.checked_add(expiry_grace_sec).is_some()` at market creation so `expire_market` can never be permanently bricked.
- **Transparency & Clean State (`lib.rs`):** Added `StrikesUpdated` event on `update_strikes` and normalized unarmed `StancePosition` branch fields to zeros.
- **Strict Rust Safety & Pedantic Clippy:** `0` `unsafe`, `0` `.unwrap()`/`.expect()`, `0` `panic!`/`todo!`/`transmute`, `0` float math, `0` unchecked arithmetic/indexing/casts across all 6 production files (`1,266` LOC; `0` own Clippy warnings, only 1 upstream Anchor `0.31.1` `#[program]` `realloc` deprecation). `[profile.release]` enables `overflow-checks = true`.
- **Rust Unit Tests:** **`9/9` passing (`0.28s`)**, including 2,500-run conservation fuzz, Pyth boundary/negative guard matrix, front-run strike guard, `u64::MAX` overflow check, and `1` micro-USDC dust check.

## Security Hardening Applied in Slot `530203615`

- **Permissionless Pyth `PriceUpdateV2` Settlement (`pyth_reader.rs`):** Replaces single-key admin `settlement_price_e6` input with zero-dependency Borsh verification of canonical Pyth `PriceUpdateV2` (`Full` signature level, exact `pyth_feed_id`, cross-multiplied `conf * 10_000 <= price * 200`, `<= 120s` staleness, checked `u128` normalization to `10^6`).
- **Permissionless Emergency Refund (`expire_market` / `MarketPhase::ExpiredRefund`):** Unlocks 100% principal refund after `settlement_ts + expiry_grace_sec` if upstream `pm-AMM` never resolves (224/266 historical Devnet markets observed unresolved past expiry).
- **Anti-Rug Strike Lock (`update_strikes`):** Strictly forbids mutating strikes once `total_vault_deposited > 0`.
- **Anti-Squat PDA Seeds (`initialize_market`):** Derives `StanceMarket` from `[b"stance_market", pm_amm_market, authority]`.
- **Rent Recovery (`claim_payout`):** Closes `StancePosition` PDA (`close = owner`) after terminal `Settled` / `ExpiredRefund` phases.
- **Go Engine Tests:** `go test ./...` passing (`pmamm`, `pricing`, `vaultsim`).
- **Frontend Build (`app/`):** `tsc --noEmit` & `vite build` clean (`0` errors).
