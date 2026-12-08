# Security Policy

## Supported Versions & Deployment Scope

Stance is currently deployed on **Solana Devnet** as a hackathon prototype. **Do not deposit mainnet funds.**

| Component | Location / Address | Security Scope |
| :--- | :--- | :--- |
| **On-Chain Anchor Vault** | `programs/stance/` · Devnet [`7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5`](https://explorer.solana.com/address/7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5?cluster=devnet) (Slot `530208042`) | **In Scope** |
| **Go Pricing & Devnet REST Engine** | `engine/` (`GET /healthz`, `GET /api/v1/snapshot`, `GET /api/v1/markets`, `POST /api/v1/quote`) | **In Scope** |
| **Single-Screen Web Cockpit** | `app/` · [GitHub Pages](https://akisinauriaki-ux.github.io/stance-solana/) | **In Scope** |
| **Third-Party Upstream Programs** | `EwanSpark/pmAMM` (`EvWE8...75yV`), Pyth Receiver (`rec5E...LtFJ`) | Out of Scope (report upstream) |
| **Devnet Infrastructure & Demo Bankroll** | Public Solana Devnet RPC rate limits, simulated `$1,000` Demo Mode balance | Out of Scope |

## Reporting a Vulnerability

If you discover a security vulnerability, arithmetic conservation bug, oracle validation flaw, or HTTP/frontend security issue, please report it responsibly **without** opening a public GitHub issue:

1. **Preferred Channel:** Submit a private report via [GitHub Security Advisories](https://github.com/akisinauriaki-ux/stance-solana/security/advisories/new).
2. **What to Include:**
   - Affected component (`programs/stance`, `engine`, or `app`) and exact file/instruction or endpoint.
   - Minimal reproduction steps, failing test vector, or Solana Devnet transaction signature.
   - Expected invariant vs. observed impact.
3. **Response Target:** Initial acknowledgement within **72 hours**, followed by triage and coordinated disclosure once a fix is verified.

## Core Security Invariants

- **On-Chain Vault Solvency (`programs/stance/`):** Checked `u128` micro-USDC arithmetic (`overflow-checks = true`, zero floats, zero `unsafe`), vault-favoring rounding (`mul_div_floor` outflows / `mul_div_ceil` debits), O(1) internal risk pools immune to SPL token donations, `expected_*_strike_e6` slippage locks, zero-CPI owner + 8-byte Anchor discriminator verification for `EwanSpark/pmAMM` and Pyth `PriceUpdateV2` (`VerificationLevel::Full`, `conf <= 200 bps`, strict settlement window), and permissionless `expire_market` emergency refunds.
- **Go API Hardening (`engine/`):** Checked `uint64` arithmetic guards (`ErrMathOverflow`), bounded `64 KiB` POST body cap, strict unknown-field JSON rejection, `ReadHeaderTimeout` / `ReadTimeout` / `WriteTimeout` / `IdleTimeout` + per-route `TimeoutHandler`, bounded-cardinality per-IP rate limiting (with `/healthz` exempted), `X-Content-Type-Options: nosniff`, and circuit-breaker Devnet polling.
- **Frontend Safety (`app/`):** Strict Content Security Policy (`default-src 'self'`, `script-src 'self'`), 100% `BigInt` micro-USDC display math, explicit wallet signing via Phantom/Solflare with zero private keys stored or handled in the browser.
