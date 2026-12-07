# Stance — Verified Solana Devnet Deployments & On-Chain Proofs

All transactions below were executed and confirmed on **Solana Devnet** (`https://api.devnet.solana.com`). Raw machine-readable proof manifest: [docs/devnet_e2e_proof.json](devnet_e2e_proof.json).

**Live Hosted Cockpit (GitHub Pages):** `https://akisinauriaki-ux.github.io/stance-solana/`

---

## Core Program Deployment & Hardened Upgrades

| Artifact | Address / Signature | Explorer Link |
| :--- | :--- | :--- |
| **Stance Program ID** (`sBPF v3`, `360,848 B`) | `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5` | [Solana Explorer](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet) |
| **ProgramData Account** (`0.9296 SOL` rent) | `6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE` | [Solana Explorer](https://explorer.solana.com/address/6cy5thFQfAb98KseG6n2XVfz3nSgfNFZujR6isVToumE?cluster=devnet) |
| **Initial Deploy TX** (`Slot 530196795`) | `5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard` | [Solana Explorer TX](https://explorer.solana.com/tx/5VxGQv9j7DsgDtZChYcA3r46u13UTtQNwnwqguXFVC7XG1njQu5N2xueE4JhqJfUHo2Mb43QFprrqjPpUXxs5ard?cluster=devnet) |
| **Hardened Upgrade TX #1 (Pyth Oracle + Emergency Refund)** (`Slot 530203615`) | `9a3xYE36okmCapYPKV8HrQ7V8jAbNAwftnhsEVwqiutf2KrKbTar5cQaMUCzDTwa6zEuHRRiaUw3jper5caZeno` | [Solana Explorer TX](https://explorer.solana.com/tx/9a3xYE36okmCapYPKV8HrQ7V8jAbNAwftnhsEVwqiutf2KrKbTar5cQaMUCzDTwa6zEuHRRiaUw3jper5caZeno?cluster=devnet) |
| **Rust Audit Upgrade TX #2 (Sealevel + Oracle Window + Strike Guard)** (`Slot 530208042`) | `2Dk1pot5UtogqKUGeRTz89zFuqdymndvo9yYLSdse46G8qPsT595E6KKkaRFqY55JJcY3DXpNPqkbCgXsUKyJhrf` | [Solana Explorer TX](https://explorer.solana.com/tx/2Dk1pot5UtogqKUGeRTz89zFuqdymndvo9yYLSdse46G8qPsT595E6KKkaRFqY55JJcY3DXpNPqkbCgXsUKyJhrf?cluster=devnet) |
| **Deployer / Upgrade Authority** | `5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D` | [Solana Explorer](https://explorer.solana.com/address/5BgLXHVe59SHdFbtU96PsniRcmhmipJ671ACSsZdir9D?cluster=devnet) |
| **Devnet Collateral Mint (`dUSDC`, 6 dec)** | `6kta4BgVao1FJATXB11SPYRRTvrUM8QaAKXxm2ZuFTjf` | [Solana Explorer](https://explorer.solana.com/address/6kta4BgVao1FJATXB11SPYRRTvrUM8QaAKXxm2ZuFTjf?cluster=devnet) |
| **`stance.so` SHA-256 (`Flags: 0x3`)** | `dd0d31a88e40ba1cd4bcb836dd284629da32ec97bb83fb42b7e5efa6027ca962` | Verified via `readelf -h` + `sha256sum` |

---

## Verified Live Devnet External Dependencies

| Dependency | Program / Account | Notes |
| :--- | :--- | :--- |
| **`EwanSpark/pmAMM` Program** | `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` | Live Devnet (`296` registered `Market` accounts verified byte-for-byte) |
| **`EwanSpark/pmAMM` Registry PDA** | `BRJBwgsW7x9ZESGbmQnhuoK6A9rEVHQ5wBdZjyJ7e8o2` | Live auto-increment market counter (48-byte zero-storm RPC read) |
| **Pyth Solana Receiver (`PriceUpdateV2`)** | `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` | Verified `VerificationLevel::Full`, `conf <= 200 bps`, `staleness <= 120s` |
| **Pyth Devnet `SOL/USD` Sponsored Feed** | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` | Feed ID `0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` |
| **Pyth Devnet `BTC/USD` Sponsored Feed** | `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` | Feed ID `0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43` |

---

## End-to-End Multi-Wallet Devnet Proof #1 — Market A (Full Lifecycle + Live Pyth Settlement)

Bound zero-CPI to live `EwanSpark/pmAMM` **Market #296** (`2BAxzXNgixHttb62zzudshiFGWiAJxXL1XG22iKkFSkM`, Pool `7RtB7xZnmgYcRhNiofLsaKjKAUuVwKuCXU63cjbvdHLz`) → Stance Market PDA `A2cryU5BL6aknqQw29Bu2Naj5VcvoErRgHivNXGdt5nu`, Vault `2EzYwTWEmNtDoSNtZDFK7r8DpGZLSV9Zpmh1wi1hiBw4`.

**Conservation Proof:** Total deposited **`$650.000000` dUSDC** → Total claimed **`$650.000000` dUSDC** → Vault remaining dust **`$0.000000`** (`0` micro-USDC bad debt).
- **Alice (Dual Stance `$300` YES Long + NO Short, Fair tier 5×):** settled at live Pyth SOL/USD `$62.641145` vs YES Fair strike `$67.055251` → `$200` matched against Bob, `$100` unmatched untouched → claimed **`$234.172200`** (`-$65.827800`) + rent closed.
- **Bob (`$200` YES Short, Fair tier 5×):** won against Alice's matched risk → claimed **`$265.827800`** (`+$65.827800`) + rent closed.
- **Carol (`$150` NO Long, Fair tier 5× — dead branch):** event resolved `YES` → **100.000000% dead-branch refund** **`$150.000000`** (`$0.000000` PnL) + rent closed.
- **Dave (`$100` YES Long, Safe tier 3×):** armed and cleanly disarmed pre-GICOT → **100% refund + rent closed**.

| Step | Action | Confirmed Devnet TX |
| :---: | :--- | :--- |
| 1 | `pm-AMM create_market #296` (*"SOL ETF weekly inflows > $250M?"*) | [CDpyZD…R yhd2](https://explorer.solana.com/tx/CDpyZDkwfWxZMKfNpkTh5nsaHfDPFd3KPoYuuPTyVy7bzn4NR9Wj2c3fBDeTVwDrx37MzASxJTkQGhkXBDRyhd2?cluster=devnet) |
| 2 | `pm-AMM initialize_pool #296` (`50 dUSDC`, dynamic, `P(YES)=60%`) | [31rMU2…Q6Rocr](https://explorer.solana.com/tx/31rMU2C7z5SM62nWEJY7aSJnLciDojwSDvAADL31R4VdRZbeePzWbGy8obxikkL762Bt679Z4VJ3kgosNBQ6Rocr?cluster=devnet) |
| 3 | `Stance initialize_market A` (Pyth SOL/USD feed, 3-tier strikes) | [pdbht8…eTUpJ](https://explorer.solana.com/tx/pdbht8WGKM3RfUMthp3ixCLtrvzUU6z52LXfkQQdmDi9as6bDYBESjPympUcmQzaUCWpcu1QBtc82TDaEpeTUpJ?cluster=devnet) |
| 4 | **Adversarial Guard:** `arm_stance` with stale strike (`+1 μUSDC`) | Rejected on-chain: `StrikeSlippageMismatch` ✓ |
| 5 | **Alice** `arm_stance` — Dual Stance `$300` (YES long + NO short, 5×) | [WwxRU8…p7rZvP](https://explorer.solana.com/tx/WwxRU8Qs3EhT6r8j51byUXApSFPn7zPMqT325NooLqNdJ3L8z8sVupMERgPJgnNSVFVnLp4JGSBaztHjHp7rZvP?cluster=devnet) |
| 6 | **Bob** `arm_stance` — `$200` YES short (Fair tier, 5×) | [5bnowe…SK8TPE](https://explorer.solana.com/tx/5bnowetug953mzz9Ta1EKxFuj8ahvF4Doq4g6bp1LFdSo5U7jdD8ieKbdHaZ1bqNdQbCyqxF5xeyc39nARSK8TPE?cluster=devnet) |
| 7 | **Carol** `arm_stance` — `$150` NO long (Fair tier, 5× — dead branch) | [kgtLEK…mX5TQr](https://explorer.solana.com/tx/kgtLEKELNKL69s8kPu9sRkB2zZ1mH52H5vj8YYjdqEcCWwKUMK9orFAfkvuMqVxGT9cGLG3EWCd4RQEjymX5TQr?cluster=devnet) |
| 8 | **Dave** `arm_stance` — `$100` YES long (Safe tier, 3×) | [5gBf5A…kR45Y](https://explorer.solana.com/tx/5gBf5AoUTHNmk1opH52FFSuwb1TAjGvpoMQVYTtDDUk6bGq8LoFgzLfVJzz3yzXxgzRqb2TBHgSEtH88Y1ikR45Y?cluster=devnet) |
| 9 | **Dave** `disarm_stance` — pre-GICOT 100% refund + rent closed | [3J7a18…ZVigNW](https://explorer.solana.com/tx/3J7a189UycAgynLLfxF69mGVG5GPnykK8AG7s2q3zFgsAKXCG8XYDiKSzvUTojv61WierPs5gXQo4ei2e5ZVigNW?cluster=devnet) |
| 10 | **Adversarial Guard:** `arm_stance` after GICOT cutoff | Rejected on-chain: `GicotPassed` ✓ |
| 11 | `pm-AMM resolve_market A` → **`YES`** | [4B55vV…mAYYHj](https://explorer.solana.com/tx/4B55vVhVtNeJqugwSVzrLfL2YWZpqTNGM6EkpPWcXw7bfRrF8rAvc8KeLCZjdQbtkPymdBQiM3w5nWCVH5mAYYHj?cluster=devnet) |
| 12 | `Stance sync_resolution A` (permissionless crank by Carol) | [2fLQax…Z5ZPs](https://explorer.solana.com/tx/2fLQax1efWwxB5ACaE2gG33WufnCDLcFJG3RwFgH27ZceeU7obqaTEAERUkXXYhrBzXA9iF2RJ3PrjJTnTFZ5ZPs?cluster=devnet) |
| 13 | `Stance settle_market A` (permissionless Pyth `SOL/USD` `$62.641145` by Bob) | [KUwiRn…1LyEFV](https://explorer.solana.com/tx/KUwiRnp2c1S6YnZJeL8edmYzGdAcgB6SvjhZwJmTPgc7dQ5XD5NEzyZgBEaALxKKZoys3eqswXy8boiH11LyEFV?cluster=devnet) |
| 14 | **Alice** `claim_payout A` → `$234.172200` + position PDA closed | [T7X9kj…Ywbzz](https://explorer.solana.com/tx/T7X9kjPfZgvyazCVvNyK2hcVvzqi2aSHe9eszFrvJj59FAsdrmCuZ3ypXb2GozkfLiEgqnXvrLpkjneBYZYwbzz?cluster=devnet) |
| 15 | **Bob** `claim_payout A` → `$265.827800` + position PDA closed | [32YdeE…Bcm63](https://explorer.solana.com/tx/32YdeEUqkge2xihMPh5FsKWetuVD8rvvrUTJ7gGAr9yJM9wfdF3tKRcMpKunNYSK5peUrep8wHqk9sZvxhEBcm63?cluster=devnet) |
| 16 | **Carol** `claim_payout A` → `$150.000000` (100% dead-branch refund) | [3UR81j…sJd9nD](https://explorer.solana.com/tx/3UR81jLGVPTXw7nDn242XwHVpxJY8GBrQFp7gBtppbp2Ct3pdBAWgnT3ytxZnH7fE8uz2qDFYM8EYNDPLWsJd9nD?cluster=devnet) |
| 17 | **Adversarial Guard:** Alice double `claim_payout` | Rejected on-chain: `AccountNotInitialized` ✓ |

---

## End-to-End Devnet Proof #2 — Market B (Liveness Escape Hatch / Emergency Refund)

Because **224 / 266** historical Devnet `pm-AMM` markets were observed unresolved past expiry, Stance implements permissionless `expire_market` → `MarketPhase::ExpiredRefund` after `settlement_ts + expiry_grace_sec`.

Bound to unresolved `EwanSpark/pmAMM` **Market #294** (`6nZ45zJBQM46y4bmxrin65mr2EhzVPid7MK6g8S1Z9Jc`) → Stance Market PDA `5cLkqi1wD3HmYoJRJpaiYtSeVZdf8oUTLVavTyxDNjWQ`.

| Step | Action | Confirmed Devnet TX |
| :---: | :--- | :--- |
| 1 | `pm-AMM create_market #294` + `initialize_pool` (never resolved) | [57SAYz…nzebrh](https://explorer.solana.com/tx/57SAYzNqG7szqE6tT51rw9hLV65btLxL8MRx6UFWe5bWkLtWB1fCYPhRZVNoRz5RzFYKyYUwmzv5Y49K3Xnzebrh?cluster=devnet) · [bw4S5P…X2dUL1](https://explorer.solana.com/tx/bw4S5PzYq82SCoRkMzYnJ7Yq5xd9Wmj91sQ9FzngSemSjaHskmkfDQprQWTZ7i2jXGMAzmiQCNc5mSc9FX2dUL1?cluster=devnet) |
| 2 | `Stance initialize_market B` (`300s` grace window) | [3sJjoo…M34WTu](https://explorer.solana.com/tx/3sJjooS8m9cJzqEkDDFo38ndUcEf2sF42g6Q1T5Q6dxAogMWLPKZhNzxg6UUDwKJkGWSY3gyk6MuNd1VQ2M34WTu?cluster=devnet) |
| 3 | **Erin** `arm_stance` — `$50.000000` YES long | [2UGbaS…kH7p2Hie](https://explorer.solana.com/tx/2UGbaS99MTaTkgjf6vETfLAcKR2EnLVEjrFYoGhL7hMWZabRp6J67vxnEMDN55Vc9FDmsrCH318vPKGmkH7p2Hie?cluster=devnet) |
| 4 | **Dave** `expire_market B` (permissionless escape hatch after grace) | [3Quo3Q…TFQ2KQ](https://explorer.solana.com/tx/3Quo3QmLCefpfgmrCt9tFqkvo8Tir32WEPwz3EDt36swQA9bMdgfi45UbHPyY3eZWSuku4HBJcmYAKvVXVTFQ2KQ?cluster=devnet) |
| 5 | **Erin** `claim_payout B` → **`$50.000000` / `$50.000000`** (100% principal refund) | [4ABuJE…gt8TdE](https://explorer.solana.com/tx/4ABuJEU3tKA3ALNGx3knrkHB7vKVMb3vfhLbirM5U9q9WWLXMvDr7tyX6GF7XFUTzsJNdpK3KpCRaBvjogt8TdE?cluster=devnet) |

---

## Live Open Third-Party `EwanSpark/pmAMM` Macro Vaults (Active on Devnet)

Two live `MarketPhase::Open` Stance vaults bound zero-CPI to real third-party `EwanSpark/pmAMM` macro markets (queried live by both our React cockpit and Go API):

| Vault | Third-Party `pm-AMM` Market | Stance Market PDA | Live TVL | Confirmed Devnet TXs |
| :--- | :--- | :--- | :---: | :--- |
| **Market C — FOMC Holds Rates Steady** (`SOL/USD` Pyth) | `F1o6PWKLFvite4DuaCUfWY34iKmL6vJQpNu4JoxDJygS` | [AijAsj7…26QdMP](https://explorer.solana.com/address/AijAsj7EbEpwrPoY3WfNMpo1wVH4mMgCrGd6jw26QdMP?cluster=devnet) | `$200.00` | Init [owcNEc…Mgs4K](https://explorer.solana.com/tx/owcNEcrbxgkKDBM4KsjHuY2999JGAbG7quGchJ9bMXWM1bAUFY7g3BV5CCL87jpkWx8JGR2NTbyiHa8gxrMgs4K?cluster=devnet) · Alice `$120` Dual [512BPp…7ANexD](https://explorer.solana.com/tx/512BPpqWnHizRGn4pbVrxQRwxF8n9mRSYfByV7gsr3d2p7G4gYWwGM9KmBTuCJMnDW4tSM48aSLK9GTb947ANexD?cluster=devnet) · Bob `$80` Short [5jVVaC…xAPtFN](https://explorer.solana.com/tx/5jVVaCUPcJ2iod8bk8KUkvjShsPmiVHJWsHPMMTxK46ZSYZ4QHDJGwhKdzJsCzynZL85DrQ1a4iDs5ypgQxAPtFN?cluster=devnet) |
| **Market D — US CPI YoY ≥ 3.1%** (`BTC/USD` Pyth) | `9SfdmFVnXT6yQCqu2qMkw7Hi2LH6ozgnnMnXTHHtXjML` | [6gTcMaP…U5H1EJ](https://explorer.solana.com/address/6gTcMaPzf37UzkeQNe3Jrn1uNNzy6UWCwR7prYU5H1EJ?cluster=devnet) | `$100.00` | Init [5Hy7tY…4ycRXRt](https://explorer.solana.com/tx/5Hy7tYc8qguYpMvS3hSD7jE5JcRp31ZoRw2MmxaMq5rBRqrv24sEuuSkKmhURNqKDrF5w5TsFyhPzebA64ycRXRt?cluster=devnet) · Carol `$100` NO Long [z79bzC…K7FwB](https://explorer.solana.com/tx/z79bzCh1DWffKYhfF9VFRS731ENbbLnJ8rnFEayFGyBqToHL7AnNQNHRnqa5tQFVBLrFBNAsS4Fyr1LicdK7FwB?cluster=devnet) |

---

## Verification & Audit Summary

- **Rust / Anchor Program (`programs/stance/`):** `9/9` Rust unit tests passing (`0.28s`, including 2,500-run conservation fuzz, Pyth boundary/negative guard matrix, front-run strike guard, `u64::MAX` overflow, `1` μUSDC dust); `0` `unsafe`, `0` `.unwrap()`/`.expect()`, `0` floats, `0` own Clippy warnings; `[profile.release]` `overflow-checks = true`.
- **Go Pricing Engine & Devnet API (`engine/`):** `5/5` packages passing `go test -race -count=1 ./...` (including 10,000-run conservation & whipsaw invariant suite), `FuzzDecodeMarket` (`7,425` execs) & `FuzzDecodePool` (`11,454` execs) passing, `go vet` `0` warnings, `staticcheck` `0` warnings, `gosec` `0` findings, `go_gate --profile fast` `PASSED (0 Tier-1 AST defects)`, live Devnet smoke test verified (`89.76%` FOMC / `90.53%` US CPI exact Gaussian `pm-AMM` implied odds + Pyth SOL/USD & BTC/USD).
- **React Single-Screen Cockpit (`app/`):** `tsc --noEmit` & `vite build` clean (`0` errors), `<ErrorBoundary>` recovery wrapper, `AbortController` + monotonic `syncSeqRef` race guard, 1-RPC `getMultipleAccounts` telemetry (zero `getProgramAccounts` storms), lazy-loaded Devnet Phantom/Solflare `arm_stance` TX builder, colorblind-safe solid/dashed SVG curves with direct end labels, `1440×810` above-the-fold visual audit verified, live on GitHub Pages.
