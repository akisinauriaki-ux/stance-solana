# Stance — Verified Solana Devnet Deployments & On-Chain Proofs

All transactions below were deployed and confirmed on **Solana Devnet** (`https://api.devnet.solana.com`).

## Core Program Deployment & Hardened Upgrade

| Artifact | Address / Signature | Explorer Link |
| :--- | :--- | :--- |
| **Stance Program ID** (`sBPF v3`, `353,704 B`) | `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5` | [Solana Explorer](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet) |
| **ProgramData Account** | `6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE` | [Solana Explorer](https://explorer.solana.com/address/6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE?cluster=devnet) |
| **Initial Deploy TX** (`Slot 530196795`) | `5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard` | [Solana Explorer TX](https://explorer.solana.com/tx/5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard?cluster=devnet) |
| **Hardened Upgrade TX (Pyth Oracle + Emergency Refund)** (`Slot 530203615`) | `9a3xYE36okmCapYPKV8HrQ7V8jAbNAwftnhsEVwqiutf2KrKbTar5cQaMUCzDTwa6zEuHRRiaUw3jper5caZeno` | [Solana Explorer TX](https://explorer.solana.com/tx/9a3xYE36okmCapYPKV8HrQ7V8jAbNAwftnhsEVwqiutf2KrKbTar5cQaMUCzDTwa6zEuHRRiaUw3jper5caZeno?cluster=devnet) |
| **Deployer / Upgrade Authority** | `5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D` | [Solana Explorer](https://explorer.solana.com/address/5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D?cluster=devnet) |

## Verified Live Devnet External Dependencies

| Dependency | Program / Account | Notes |
| :--- | :--- | :--- |
| **`EwanSpark/pmAMM` Program** | `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` | Live Devnet (`266` `Market` + `257` `Pool` accounts verified byte-for-byte) |
| **Pyth Solana Receiver (`PriceUpdateV2`)** | `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` | Verified `VerificationLevel::Full`, `conf <= 200 bps`, `staleness <= 120s` |
| **Pyth Devnet `SOL/USD` Sponsored Feed** | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` | Feed ID `0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` |
| **Pyth Devnet `BTC/USD` Sponsored Feed** | `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` | Feed ID `0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43` |

## Security Hardening Applied in Slot `530203615`

- **Permissionless Pyth `PriceUpdateV2` Settlement (`pyth_reader.rs`):** Replaces single-key admin `settlement_price_e6` input with zero-dependency Borsh verification of canonical Pyth `PriceUpdateV2` (`Full` signature level, exact `pyth_feed_id`, cross-multiplied `conf * 10_000 <= price * 200`, `<= 120s` staleness, post-event publish window, checked `u128` normalization to `10^6`).
- **Permissionless Emergency Refund (`expire_market` / `MarketPhase::ExpiredRefund`):** Unlocks 100% principal refund after `settlement_ts + expiry_grace_sec` if upstream `pm-AMM` never resolves (224/266 historical Devnet markets observed unresolved past expiry).
- **Anti-Rug Strike Lock (`update_strikes`):** Strictly forbids mutating strikes once `total_vault_deposited > 0`.
- **Anti-Squat PDA Seeds (`initialize_market`):** Derives `StanceMarket` from `[b"stance_market", pm_amm_market, authority]`.
- **Rent Recovery (`claim_payout`):** Closes `StancePosition` PDA (`close = owner`) after terminal `Settled` / `ExpiredRefund` phases.
- **Rust Unit Tests:** `8/8` passing (`0.23s`), including 2,500-run conservation fuzz + Pyth negative guard matrix.
- **Go Engine Tests:** `go test ./...` passing (`pmamm`, `pricing`, `vaultsim`).
- **Frontend Build (`app/`):** `tsc --noEmit` & `vite build` clean (`0` errors).
