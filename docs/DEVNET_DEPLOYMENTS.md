# Stance — Verified Solana Devnet Deployments & On-Chain Proofs

All transactions below were deployed and confirmed on **Solana Devnet** (`https://api.devnet.solana.com`).

## Core Program Deployment

| Artifact | Address / Signature | Explorer Link |
| :--- | :--- | :--- |
| **Stance Program ID** (`sBPF v3`, `337,784 B`) | `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5` | [Solana Explorer](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet) |
| **ProgramData Account** | `6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE` | [Solana Explorer](https://explorer.solana.com/address/6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE?cluster=devnet) |
| **Deploy Transaction** (`Slot 530196795`) | `5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard` | [Solana Explorer TX](https://explorer.solana.com/tx/5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard?cluster=devnet) |
| **Deployer / Upgrade Authority** | `5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D` | [Solana Explorer](https://explorer.solana.com/address/5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D?cluster=devnet) |
| **External `EwanSpark/pmAMM` Program** | `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` | [Solana Explorer](https://explorer.solana.com/address/EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV?cluster=devnet) |

## Build & Verification Metadata

- **Date:** December 6, 2026 (`18:45 UTC` / `22:45 GET`)
- **Toolchain:** Agave `solana-cli 4.4.2`, `cargo-build-sbf 4.5.0`, `platform-tools v1.57`, Anchor `0.31.x` (`--arch v3`)
- **ELF Header:** `Flags: 0x3` (sBPF v3), `337,784` bytes (`0x52778`), rent-exempt `0.870239275 SOL`
- **Owner:** `BPFLoaderUpgradeab1e11111111111111111111111`
- **Go Engine Tests:** `go test ./...` passing (`pmamm`, `pricing`, `vaultsim`)
- **Frontend Build (`app/`):** `tsc --noEmit` & `vite build` clean (`0` errors)
