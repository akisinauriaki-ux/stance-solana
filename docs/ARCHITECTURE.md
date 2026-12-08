# Stance — System Architecture & Formal Invariants

> **Stack:** Rust / Anchor `0.31.1` (Solana Devnet, `sBPF v3`) + Go `1.26` (Zero-Dep Pricing / Devnet Poller / REST API / 10k-Run Stress Engine) + React 19 / TypeScript / Vite (Single-Screen Cockpit)  
> **Deployed Stance Program (Slot `530208042`):** `7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5`  
> **Live `EwanSpark/pmAMM` Dependency:** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`  
> **Live Pyth Solana Receiver (`PriceUpdateV2`):** `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`

---

## 1. End-to-End 3-Layer System Diagram

```mermaid
flowchart LR
    subgraph Devnet["Solana Devnet"]
        PM["EwanSpark/pmAMM\nEvWE8...75yV\n(Registry + Market + Pool PDAs)"]
        PYTH["Pyth Receiver PriceUpdateV2\nrec5E...LtFJ\n(SOL/USD & BTC/USD Feeds)"]
        STANCE["Stance Vault Program\n7kJ7B...jED5 (Anchor 0.31.1 · 1,266 LOC)\nStanceMarket + StancePosition PDAs\nIsolated SPL dUSDC Vaults"]
        PM -->|"Zero-CPI Borsh Read\n(Owner + 8B Disc + Pool Link)"| STANCE
        PYTH -->|"Permissionless PriceUpdateV2\n(Full Verif · conf <= 200bps · <=120s)"| STANCE
    end

    subgraph GoEngine["Go Engine (engine/)"]
        READER["Cached 15s Devnet Poller\nCircuit Breaker + Jitter Backoff\npm-AMM Gaussian p(t) + Pyth v2"]
        SOLVER["No-Arbitrage 3-Tier Strike Solver\np·F_YES + (1-p)·F_NO = S_0\n+ Crowd-Tilt Bonus"]
        STRESS["10,000-Run Invariant & Whipsaw\nConservation Suite + Fuzzers"]
        API["Hardened REST API\nPer-IP Rate Limiter + Timeouts\n/healthz · /api/v1/snapshot · /markets · /quote"]
        READER --> SOLVER --> API
    end

    subgraph Frontend["Single-Screen Cockpit (app/)"]
        UI["React 19 + TS + Vite (GitHub Pages)\nOffense / Defense / Dual Stance\n100% BigInt Math + 1-RPC Telemetry\nLazy Phantom/Solflare arm_stance TX"]
    end

    PM -->|"RPC Account Fetch"| READER
    PYTH -->|"RPC Account Fetch"| READER
    API -.->|"Optional VITE_STANCE_API_URL"| UI
    STANCE -->|"1-RPC getMultipleAccounts + Wallet Sign"| UI
```

---

## 2. Zero-CPI On-Chain Integrations

Instead of pulling in fragile cross-program crate dependencies or Anchor version mismatches, **Stance** directly verifies program ownership, 8-byte Anchor discriminators, and raw Borsh byte layouts for both `EwanSpark/pmAMM` and Pyth `PriceUpdateV2` using zero-dependency checked slice decoders (`programs/stance/src/pm_amm_reader.rs` and `programs/stance/src/pyth_reader.rs`).

### 2.1 `EwanSpark/pmAMM` `Market` Exact Binary Layout
- **Pinned Owner:** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
- **Pinned 8-byte Anchor Discriminator (`sha256("account:Market")[..8]`):** `[219, 190, 213, 55, 0, 227, 198, 154]`
- **Strict Bool Guard:** `resolved`, `winning_outcome`, and `outcome_set` reject any byte outside `{0, 1}`.

| Byte Offset | Size | Field | Type | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `0..8` | 8 | `discriminator` | `[u8; 8]` | Verified against `PM_AMM_MARKET_DISC` |
| `8..40` | 32 | `authority` | `Pubkey` | Market resolver authority |
| `40..72` | 32 | `yes_mint` | `Pubkey` | YES SPL Mint (`TOKEN_DECIMALS = 6`) |
| `72..104` | 32 | `no_mint` | `Pubkey` | NO SPL Mint (`TOKEN_DECIMALS = 6`) |
| `104..136` | 32 | `collateral_mint` | `Pubkey` | Collateral SPL Mint |
| `136..144` | 8 | `resolution_time` | `i64` | Unix timestamp (LE) — must satisfy `gicot_ts < resolution_time < settlement_ts` |
| `144` | 1 | `resolved` | `bool` | `1` when resolved |
| `145` | 1 | `winning_outcome` | `bool` | `1 = YES wins`, `0 = NO wins` |
| `146` | 1 | `outcome_set` | `bool` | Must be `1` alongside `resolved == 1` to activate |
| `147..155` | 8 | `market_id` | `u64` | Unique pm-AMM market nonce |
| `155..` | var | `title` + `bump` | `String`, `u8` | Bounds-checked Borsh length + 1-byte PDA bump |

### 2.2 `EwanSpark/pmAMM` `Pool` Layout & Gaussian Implied Probability
- **Pinned Owner:** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
- **Pinned 8-byte Anchor Discriminator (`sha256("account:Pool")[..8]`):** `[241, 154, 109, 4, 17, 177, 109, 188]`
- **Binding Check:** On-chain `initialize_market` verifies `pool.market == pm_amm_market.key()` and `pool.total_collateral > 0`.
- **Exact Raw-Liquidity Scaling (`engine/pmamm/pmamm.go`):** `EwanSpark/pmAMM` initializes `liquidity_param` by scaling raw 6-decimal collateral (`u64`) by `SCALE = 10^12`, yielding `10^18` units per `1.0` human USDC (`SCALE * 10^6`).
- **Implied YES Probability:**
  - Static pool: $L_{\text{eff}} = L$ (`liquidity_param / 10^18`)
  - Dynamic pool: $L_{\text{eff}}(t) = L_0 \sqrt{\frac{T - t}{T - t_0}}$
  - Implied probability: $p(t) = \Phi\!\left(\frac{y - x}{L_{\text{eff}}(t)}\right)$, where $x, y$ are human-unit `yes_reserve` and `no_reserve` SPL balances and $\Phi$ is the standard normal CDF.

### 2.3 Pyth Receiver `PriceUpdateV2` Zero-CPI Verification (`pyth_reader.rs`)
- **Pinned Owner:** `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`
- **Pinned 8-byte Anchor Discriminator (`sha256("account:PriceUpdateV2")[..8]`):** `[34, 241, 35, 99, 157, 126, 244, 205]`
- **Minimum Full Length:** `133` bytes (`write_authority` at `8..40`, `VerificationLevel::Full == 1` at `40`, `feed_id` at `41..73`, `price: i64` at `73..81`, `conf: u64` at `81..89`, `exponent: i32` at `89..93`, `publish_time: i64` at `93..101`, `posted_slot: u64` at `125..133`).
- **On-Chain Safety Gates:**
  1. `VerificationLevel::Full` (`byte[40] == 1`) — rejects partial Wormhole guardian attestations.
  2. Exact `feed_id == market.pyth_feed_id` (32-byte Hermes ID pinned at `initialize_market`).
  3. Strictly positive price and supported exponent `-18 <= expo <= 0`, normalized via checked `u128` to micro-USDC (`10^-6`).
  4. Exact cross-multiplied confidence cap: `conf * 10_000 <= price * 200` (`<= 2.00%` uncertainty).
  5. Strict freshness & settlement window binding: `publish_time <= now + 30s`, `now - publish_time <= 120s`, and `settlement_ts <= publish_time <= settlement_ts + expiry_grace_sec` (eliminates pre-settlement replay and post-expiry cherry-picking).

---

## 3. On-Chain Vault Design (`programs/stance/`, Anchor `0.31.1`, `1,266 LOC`)

Hardened modular layout across 6 files (`lib.rs`, `state.rs`, `math.rs`, `pm_amm_reader.rs`, `pyth_reader.rs`, `errors.rs`) + unit/fuzz `tests.rs` with `[profile.release] overflow-checks = true`, `0` `unsafe`, `0` `.unwrap()`/`.expect()`, `0` floating-point ops, and `0` own Clippy warnings.

### 3.1 Monotonic Finite State Machine (`MarketPhase`)

```mermaid
stateDiagram-v2
    [*] --> Open: initialize_market
    Open --> ActivatedYes: sync_resolution (now >= gicot_ts && now < unlock_ts && pm_amm YES)
    Open --> ActivatedNo: sync_resolution (now >= gicot_ts && now < unlock_ts && pm_amm NO)
    ActivatedYes --> Settled: settle_market (permissionless Pyth v2 within settlement window)
    ActivatedNo --> Settled: settle_market (permissionless Pyth v2 within settlement window)
    Open --> ExpiredRefund: expire_market (permissionless once now >= settlement_ts + expiry_grace_sec)
    ActivatedYes --> ExpiredRefund: expire_market (permissionless once now >= settlement_ts + expiry_grace_sec)
    ActivatedNo --> ExpiredRefund: expire_market (permissionless once now >= settlement_ts + expiry_grace_sec)
    Settled --> [*]: claim_payout (conserved PnL or 100% dead-branch refund + close PDA)
    ExpiredRefund --> [*]: claim_payout (100% principal refund + close PDA)
```

> **Partitioned Window Guarantee:** `sync_resolution` and `settle_market` require `now < settlement_ts + expiry_grace_sec`, while `expire_market` requires `now >= settlement_ts + expiry_grace_sec` — eliminating race ambiguity at the expiry boundary.

### 3.2 PDA Account Layouts

#### `StanceMarket` (`516` bytes on-chain; 3-seed PDA: `[b"stance_market", pm_amm_market.key().as_ref(), authority.key().as_ref()]`)
Including `authority` in the PDA prevents third-party canonical PDA squatting on any popular `pm-AMM` market.
- `authority: Pubkey`, `pm_amm_market: Pubkey`, `pm_amm_pool: Pubkey`, `collateral_mint: Pubkey`, `vault: Pubkey` (`[b"stance_vault", market.key().as_ref()]`)
- `pyth_feed_id: [u8; 32]` — pinned Pyth Hermes feed ID (e.g., SOL/USD or BTC/USD)
- `gicot_ts: i64`, `resolution_ts: i64`, `settlement_ts: i64`, `expiry_grace_sec: i64` (`[300s, 30d]`)
- `spot_anchor_e6: u64`, `yes_strikes_e6: [u64; 3]`, `no_strikes_e6: [u64; 3]`
- `phase: MarketPhase` (`Open | ActivatedYes | ActivatedNo | Settled | ExpiredRefund`), `winning_yes: bool`
- `settlement_price_e6: u64`, `settlement_publish_ts: i64`
- **Per-Tier Raw Collateral & O(1) Risk-Equivalent Pools (`[u64; 3]` each):**
  - `yes_long_pool`, `yes_short_pool`, `no_short_pool`, `no_long_pool`
  - `yes_long_risk`, `yes_short_risk`, `no_short_risk`, `no_long_risk` (5×-normalized active risk; makes vault payouts strictly immune to direct SPL token donations!)
- `total_vault_deposited: u64`, `total_vault_claimed: u64`, `bump: u8`, `vault_bump: u8`

#### `StancePosition` (PDA: `[b"stance_pos", market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()]`)
Supports both **single-deposit dual-branch reuse** (`YES + NO` backed by one `deposit_u64` inside one mutually exclusive event) and **multi-ticket / multi-vault bankroll partitioning** across isolated SPL vaults:
- `market`, `owner`, `position_id: u64`, `deposit_u64: u64`
- `yes_armed`, `yes_is_long`, `yes_tier: u8`, `yes_leverage_bps: u16` (`10_000..=50_000`, i.e. `1×..=5×`)
- `no_armed`, `no_is_short`, `no_tier: u8`, `no_leverage_bps: u16`
- `claimed: bool`, `bump: u8` (account closed via `close = owner` on `disarm_stance` and `claim_payout`, returning SOL rent lamports and preventing double-claim replay).

### 3.3 Exact Clamped `u128` Conservation Math (`math.rs`)
All on-chain arithmetic uses checked `u128` integers in micro-USDC (`10^6`) — **zero floating-point ops**:
1. **Risk-Equivalent Decomposition (`active_risk_stake`):**
   - For deposit $d$ and leverage $\ell_{\text{bps}} \in [10\,000, 50\,000]$ (capped at `MAX_LEV_BPS = 50_000` = `5×`):
     $$r = \left\lfloor \frac{d \cdot \ell_{\text{bps}}}{50\,000} \right\rfloor, \qquad b = d - r$$
   - The unlevered safety buffer $b$ never enters counterparty risk and is always returned 100%.
2. **Pro-Rata Matching with Directional Rounding (Zero Bad Debt):**
   - On winning branch tier $k$ with long risk pool $L_k$ and short risk pool $S_k$, matched pool is $M_k = \min(L_k, S_k)$.
   - Normalized clamped move ratio at settlement price $S_T$ vs strike $F$:
     $$\tau_{e6} = \min\!\left(10^6,\; \left\lfloor \frac{|S_T - F| \cdot 5 \cdot 10^6}{F} \right\rfloor\right)$$
   - **Winners** round strictly down (`mul_div_floor`):
     $$m = \left\lfloor \frac{r \cdot M_k}{\text{side}_k} \right\rfloor, \qquad \text{gain} = \left\lfloor \frac{m \cdot \tau_{e6}}{10^6} \right\rfloor, \qquad \text{payout} = b + (r - m) + m + \text{gain}$$
   - **Losers** round debits strictly up (`mul_div_ceil`):
     $$m = \min\!\left(r,\; \left\lceil \frac{r \cdot M_k}{\text{side}_k} \right\rceil\right), \qquad \text{loss} = \min\!\left(m,\; \left\lceil \frac{m \cdot \tau_{e6}}{10^6} \right\rceil\right), \qquad \text{payout} = b + (r - m) + (m - \text{loss})$$
   - **Theorem:** $\sum_{i \in \text{Winners}} \text{payout}_i + \sum_{j \in \text{Losers}} \text{payout}_j \le \sum d_i$ unconditionally (`$0.000000` bad debt), reinforced by an explicit runtime check `total_vault_claimed <= total_vault_deposited`.
3. **100% Dead-Branch & Emergency Refunds:**
   - Unactivated branch (`!armed_on_winning_branch`) or `MarketPhase::ExpiredRefund` returns `payout = deposit_u64` (100% intact).

### 3.4 Anchor Instruction Set (8 Hardened Instructions)
1. `initialize_market` — Zero-CPI validates `pm_amm_market` + `pm_amm_pool`, pins `pyth_feed_id`, `gicot_ts < resolution_ts < settlement_ts`, and `expiry_grace_sec ∈ [300s, 30d]`, creates 3-seed `StanceMarket` + SPL `vault`.
2. `update_strikes` — Authority refreshes 3-tier strikes **only** while `Open`, `clock < gicot_ts`, and **`total_vault_deposited == 0`** (blocks moving strikes after any depositor enters).
3. `arm_stance` — User deposits `deposit_u64` (checked via post-CPI `vault.reload()` exact balance delta), enforces `expected_yes_strike_e6` / `expected_no_strike_e6` (`StrikeSlippageMismatch` blocks same-slot front-running), and opens `StancePosition`. Blocked once `clock >= gicot_ts`.
4. `disarm_stance` — Pre-GICOT atomic cancellation: CEI rollback of pools, 100% USDC refund, and `close = owner` rent reclaim.
5. `sync_resolution` — Permissionless crank (`now ∈ [gicot_ts, unlock_ts)`) reading live `EwanSpark/pmAMM` bytes (`resolved && outcome_set`) → `ActivatedYes` or `ActivatedNo`.
6. `settle_market` — Permissionless Pyth `PriceUpdateV2` settlement (`now ∈ [settlement_ts, unlock_ts)`) → `Settled`. Zero admin price override key.
7. `expire_market` — Permissionless liveness escape hatch (`now >= settlement_ts + expiry_grace_sec`) → `ExpiredRefund`, unlocking 100% principal refunds if upstream `pm-AMM` stalls (built after observing 224/266 historical Devnet `pm-AMM` markets unresolved past expiry).
8. `claim_payout` — Transfers exact conserved payout / dead-branch refund / expiry refund and closes `StancePosition` (`close = owner`).

---

## 4. Go Pricing, Devnet Poller & Hardened REST API (`engine/`)

Zero external Go dependencies (`go 1.26`), `5/5` packages passing `go test -race -count=1 ./...`, `0` `go vet`, `0` `staticcheck`, and `0` `gosec` findings:
- **`engine/pmamm/`** — Zero-dep Solana Devnet JSON-RPC client with bounded `http.Transport`, `Market`/`Pool` Borsh decoders (strict `0|1` bool checks, exact `10^18` raw-liquidity Gaussian `p(t)`, `NaN`/`Inf` guards), Pyth `PriceUpdateV2` decoder, and Go native fuzz targets (`FuzzDecodeMarket`, `FuzzDecodePool`).
- **`engine/pricing/`** — 3-tier No-Arbitrage Conditional Forward solver (`p·F_YES + (1-p)·F_NO = S_0` verified to `<= 1` μUSDC), Crowd-Tilt efficiency/bonus calculator, and honest isolated-margin pre-news rumor crash simulator (`liq_drop = 1/lev - mmr`).
- **`engine/vaultsim/`** — Exact Go mirror of Rust `math.rs` + **10,000-run randomized conservation, gap-jump, and pre-news whipsaw stress suite** proving `$0.000000` bad debt.
- **`engine/api/` & `engine/cmd/server/`** — Production-hardened REST API (`GET /healthz`, `GET /api/v1/snapshot`, `GET /api/v1/markets`, `POST /api/v1/quote`) with 15s background Devnet poller, circuit breaker + `crypto/rand` jitter backoff, bounded per-IP token-bucket rate limiter (exempting `/healthz`) with periodic stale-IP eviction, `64 KiB` `http.MaxBytesReader`, `ReadHeaderTimeout` / `ReadTimeout` / `WriteTimeout` / `IdleTimeout` + `http.TimeoutHandler`, `X-Content-Type-Options: nosniff`, panic recovery, CORS, and graceful `SIGTERM` drain (`wg.Wait()`).

---

## 5. Single-Screen Cockpit (`app/`)

- **Stack:** React 19 + TypeScript + Vite + Tailwind CSS v4, hosted on GitHub Pages (`https://akisinauriaki-ux.github.io/stance-solana/`).
- **Exact Math:** 100% `BigInt` micro-USDC arithmetic mirroring Rust `math.rs`, strict positive decimal input parser (`parseUsdInputToE6`), exact BigInt quick-allocation (`25%` / `50%` / `Max`).
- **Telemetry & Wallet Execution:** 1-RPC `getMultipleAccounts` + `getSlot` (zero `getProgramAccounts` storms), `AbortController` + monotonic `syncSeqRef` race guard, `<ErrorBoundary>` crash recovery, and lazy-loaded `@solana/web3.js` v3.2.1 Devnet `arm_stance` TX builder for Phantom / Solflare.
- **Accessibility & Density:** Colorblind-safe solid (`F_YES`) + dashed (`F_NO`) SVG curves with direct end labels, inline validation feedback, zero horizontal overflow on desktop (`1440×810`) and mobile (`390×844`).
