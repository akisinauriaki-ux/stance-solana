# Stance — System Architecture & Formal Invariants

> **Stack:** Rust / Anchor `0.31.1` (Solana Devnet) + Go `1.22+` (Pricing / Keeper / 10k-Run Stress Engine) + TypeScript / React / Vite (Single-Screen Cockpit)  
> **Live Devnet Dependency:** `EwanSpark/pmAMM` — Program ID `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`

---

## 1. End-to-End 3-Layer System Diagram

```mermaid
flowchart LR
    subgraph Devnet["Solana Devnet"]
        PM["EwanSpark/pmAMM\nEvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV\n(Market + Pool PDAs)"]
        PYTH["Spot Oracle / Pyth SOL-USD\n(or Verified Devnet Price Feed)"]
        STANCE["Stance Vault Program\nAnchor 0.31.1 (<=600 LOC)\nStanceMarket + StancePosition PDAs\nUSDC Vault SPL Account"]
        PM -->|"Zero-CPI Borsh Read\n(Owner + 8B Discriminator Check)"| STANCE
        PYTH -->|"Spot Entry / Exit Price"| STANCE
    end

    subgraph GoEngine["Go Engine (engine/)"]
        READER["Devnet RPC Poller\npm-AMM Reserves + Pool L_eff"]
        SOLVER["No-Arbitrage 3-Tier Strike Solver\np*F_YES + (1-p)*F_NO = S_0\n+ Crowd-Tilt Bonus"]
        STRESS["10,000-Run Invariant & Whipsaw\nConservation Verifier (go test -race)"]
        API["REST / WebSocket API\n+ Demo Crank / Rumor Simulator"]
        READER --> SOLVER --> API
    end

    subgraph Frontend["Cockpit UI (app/)"]
        UI["React + TS + Vite\nOffense / Defense / Dual Stance\n3-Tier Strikes + Poka-Yoke Preview\n-12% Rumor Crash-Test"]
    end

    PM -->|"RPC Account Fetch"| READER
    STANCE -->|"RPC State Sync"| READER
    API <-->|"JSON / WS"| UI
    UI -->|"Wallet TX (Devnet) or Sim (Demo)"| STANCE
```

---

## 2. Zero-CPI Integration with Live `EwanSpark/pmAMM`

Instead of pulling in fragile cross-program crate dependencies or CPI version mismatches, **Stance** directly verifies and parses `EwanSpark/pmAMM` accounts on-chain (using exact layouts verified verbatim in `research/pm_amm_reference/`).

### 2.1 `pm_amm::Market` Exact Binary Layout
- **Required Owner:** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
- **Required 8-byte Anchor Discriminator:** `sha256("account:Market")[..8]`

| Byte Offset | Size | Field | Type | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `0..8` | 8 | `discriminator` | `[u8; 8]` | Verified against `sha256("account:Market")[..8]` |
| `8..40` | 32 | `authority` | `Pubkey` | Market resolver authority |
| `40..72` | 32 | `yes_mint` | `Pubkey` | YES SPL Mint (`TOKEN_DECIMALS = 6`) |
| `72..104` | 32 | `no_mint` | `Pubkey` | NO SPL Mint (`TOKEN_DECIMALS = 6`) |
| `104..136` | 32 | `collateral_mint` | `Pubkey` | Collateral SPL Mint |
| `136..144` | 8 | `resolution_time` | `i64` | Unix timestamp (LE) — must satisfy `gicot_ts < resolution_time` |
| `144` | 1 | `resolved` | `bool` | `1` when resolved |
| `145` | 1 | `winning_outcome` | `bool` | `1 = YES wins`, `0 = NO wins` |
| `146` | 1 | `outcome_set` | `bool` | Must be `1` alongside `resolved == 1` to activate |
| `147..155` | 8 | `market_id` | `u64` | Unique pm-AMM market nonce |
| `155..` | var | `title` + `bump` | `String`, `u8` | Borsh string + 1-byte PDA bump |

### 2.2 `pm_amm::Pool` Exact Binary Layout & Gaussian Probability
- **Required Owner:** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
- **Required 8-byte Anchor Discriminator:** `sha256("account:Pool")[..8]`
- **Constants (`constants.rs`):** `SCALE = 10^12`, `TOKEN_DECIMALS = 6`

| Byte Offset | Size | Field | Type |
| :--- | :--- | :--- | :--- |
| `0..8` | 8 | `discriminator` | `[u8; 8]` |
| `8..40` | 32 | `market` | `Pubkey` |
| `40..72` | 32 | `yes_reserve` | `Pubkey` |
| `72..104` | 32 | `no_reserve` | `Pubkey` |
| `104..136` | 32 | `collateral_reserve` | `Pubkey` |
| `136..168` | 32 | `lp_mint` | `Pubkey` |
| `168..184` | 16 | `liquidity_param` | `u128` |
| `184..200` | 16 | `initial_liquidity` | `u128` |
| `200..208` | 8 | `creation_time` | `i64` |
| `208..216` | 8 | `maturity_time` | `i64` |
| `216` | 1 | `is_dynamic` | `bool` |
| `217..225` | 8 | `total_collateral` | `u64` |
| `225..227` | 2 | `fee_bps` | `u16` |
| `227` | 1 | `bump` | `u8` |

**Exact Implied Probability (from `invariant.rs`):**
- Let $x$ = scaled `yes_reserve` balance, $y$ = scaled `no_reserve` balance.
- Effective liquidity:
  - Static: $L_{\text{eff}} = L$ (`liquidity_param`)
  - Dynamic: $L_{\text{eff}}(t) = L_0 \sqrt{\frac{T - t}{T - t_0}}$
- Implied YES probability:
  $$p(t) = \Phi\!\left(\frac{y - x}{L_{\text{eff}}(t)}\right)$$
  where $\Phi$ is the standard normal CDF (`invariant.rs:76-83`).

---

## 3. On-Chain Vault Design (`programs/stance/`, Anchor `0.31.1`)

### 3.1 Finite State Machine (`MarketPhase`)

```mermaid
stateDiagram-v2
    [*] --> Open: initialize_market
    Open --> GicotLocked: clock >= gicot_ts (auto-enforced)
    GicotLocked --> ActivatedYes: sync_resolution (pm_amm.resolved && winning_outcome==true)
    GicotLocked --> ActivatedNo: sync_resolution (pm_amm.resolved && winning_outcome==false)
    ActivatedYes --> Settled: settle_market (post-event spot price finalized)
    ActivatedNo --> Settled: settle_market (post-event spot price finalized)
    Settled --> [*]: claim_payout (all users withdraw exact conserved USDC)
```

### 3.2 PDA Account Layouts

#### `StanceMarket` (PDA seeds: `[b"stance_market", pm_amm_market.key().as_ref()]`)
- `authority: Pubkey`
- `pm_amm_market: Pubkey` — verified live `EwanSpark/pmAMM` `Market` account
- `pm_amm_pool: Pubkey` — verified `EwanSpark/pmAMM` `Pool` account
- `collateral_mint: Pubkey` — USDC mint (6 decimals)
- `vault: Pubkey` — PDA-owned SPL token account (`[b"stance_vault", stance_market.key().as_ref()]`)
- `gicot_ts: i64` — hard cutoff timestamp (`gicot_ts < pm_amm_market.resolution_time`)
- `settlement_ts: i64` — post-event settlement timestamp (`settlement_ts > pm_amm_market.resolution_time`)
- `spot_anchor_e6: u64` — reference SOL spot price at market lock (`1e6` micro-USD)
- `yes_strikes_e6: [u64; 3]` — 3 pre-computed Offense (`YES`) strikes: `[Safe, Fair, Aggressive]`
- `no_strikes_e6: [u64; 3]` — 3 pre-computed Defense (`NO`) strikes: `[Safe, Fair, Aggressive]`
- `phase: MarketPhase` — `Open | GicotLocked | ActivatedYes | ActivatedNo | Settled`
- `settlement_price_e6: u64` — post-event final spot price (`1e6`)
- **Per-Branch Matched Pool Totals (micro-USDC `u64`):**
  - `yes_long_pool: [u64; 3]` — Offense (`IF YES → Long`) committed per tier
  - `yes_short_pool: [u64; 3]` — Counterparty (`IF YES → Short`) committed per tier
  - `no_short_pool: [u64; 3]` — Defense (`IF NO → Crash-Shield Short`) committed per tier
  - `no_long_pool: [u64; 3]` — Counterparty (`IF NO → Long`) committed per tier
- `total_vault_deposited: u64` — running exact sum of deposited micro-USDC
- `total_vault_claimed: u64` — running exact sum of claimed micro-USDC
- `bump: u8`

#### `StancePosition` (PDA seeds: `[b"stance_pos", stance_market.key().as_ref(), owner.key().as_ref(), &position_id.to_le_bytes()]`)
Supports **both** **single-deposit dual-branch reuse** within a ticket **and** **unlimited multi-ticket / multi-vault bankroll allocation** (e.g., splitting USDC across multiple strike tiers inside the same event *and* across multiple independent `EwanSpark/pmAMM` event vaults — each event vault remains strictly isolated so cross-event correlation can never create insolvency):
- `market: Pubkey`
- `owner: Pubkey`
- `position_id: u64` — caller-chosen ticket nonce (`0, 1, 2...`) allowing multiple concurrent tickets per wallet per market
- `deposit_u64: u64` — **single locked USDC deposit** for this ticket (micro-USDC `10^6`)
- `yes_armed: bool` — whether the `YES` branch is armed
- `yes_is_long: bool` — `true` = Offense Long, `false` = Counterparty Short
- `yes_tier: u8` — `0 = Safe`, `1 = Fair`, `2 = Aggressive`
- `yes_leverage_bps: u16` — `10_000` (1×) to `50_000` (5×)
- `no_armed: bool` — whether the `NO` branch is armed (reuses the SAME `deposit_u64`!)
- `no_is_short: bool` — `true` = Defense Crash-Shield Short, `false` = Counterparty Long
- `no_tier: u8` — `0 = Safe`, `1 = Fair`, `2 = Aggressive`
- `no_leverage_bps: u16` — `10_000` (1×) to `50_000` (5×)
- `claimed: bool`
- `bump: u8`

> **Multi-Vault Solvency Rule:** Within a single `StanceMarket` vault, a ticket's `deposit_u64` may safely back **both** `YES` and `NO` because the binary outcome is mutually exclusive. Across *different* event vaults (e.g., SOL ETF vs. FOMC Rate Cut), capital is strictly partitioned into separate vault SPL token accounts — never double-pledged across correlated events.

### 3.3 Exact Clamped Integer PnL & Zero-Bad-Debt Conservation Math
All on-chain arithmetic uses **checked `u128` intermediate math** with `micro-USDC (10^6)` integers — **zero floating point on-chain**.

Suppose `pm-AMM` resolves `YES` (`ActivatedYes`) and settles at final price $S_T$ (`settlement_price_e6`), for a given strike tier $k \in \{0, 1, 2\}$ with conditional entry strike $F = \text{yes\_strikes\_e6}[k]$:
1. **Unmatched Excess Refund:**
   - Let $L_k = \text{yes\_long\_pool}[k]$ and $S_k = \text{yes\_short\_pool}[k]$.
   - Matched pool size on each side: $M_k = \min(L_k, S_k)$.
   - Every participant's active matched collateral is strictly proportional:
     $$d_{\text{matched}} = \left\lfloor \frac{d \cdot M_k}{\text{side\_pool}_k} \right\rfloor, \qquad d_{\text{unmatched}} = d - d_{\text{matched}}$$
   - Unmatched collateral $d_{\text{unmatched}}$ earns **0 PnL** and refunds **100% intact**.
2. **Clamped Leveraged Transfer Ratio $\tau \in [-1, +1]$ (scaled by `10^6`):**
   - Raw price move from strike: $\Delta = \frac{S_T - F}{F}$
   - Leverage multiplier: $\ell = \text{leverage\_bps} / 10\,000$ (uniform per tier or weighted pro-rata within pool)
   - To guarantee **100% vault solvency** (zero bad debt, zero socialized loss), pool-level transfer fraction is clamped strictly to $[-1, +1]$:
     $$\text{pnl\_transfer} = \text{clamp}\!\left(\left\lfloor \frac{d_{\text{matched}} \cdot \ell \cdot (S_T - F)}{F} \right\rfloor,\; -d_{\text{matched}},\; +d_{\text{matched}}\right)$$
   - Every winning micro-USDC paid to the winning side comes **1-for-1** from the losing side's locked $M_k$, with integer division dust strictly remaining conservative (floor on payouts):
     $$\sum_{i \in \text{Long}} \text{payout}_i + \sum_{j \in \text{Short}} \text{payout}_j \le L_k + S_k$$
3. **Dead Branch Refund:**
   - If `pm-AMM` resolves `YES` and a user only armed `Defense (NO)` (`yes_armed == false`), their active branch did not trigger ⇒ `payout = deposit_u64` (**exact 100% automatic refund**).
   - If a user armed **Dual Stance** (`yes_armed == true` AND `no_armed == true`), `yes` settles per step 1–2 and `no` vanishes cleanly with zero double-spend because both drew from the single `deposit_u64`.

### 3.4 Anchor Instruction Set (7 Minimal Instructions, Target ~480–540 LOC)
1. `initialize_market` — Validates `pm_amm_market` + `pm_amm_pool`, sets `gicot_ts`, `settlement_ts`, initial 3-tier strikes, creates PDA vault.
2. `update_strikes` — Authority/keeper updates 3-tier no-arbitrage strikes while `phase == Open` and `clock < gicot_ts` (blocked after GICOT).
3. `arm_stance` — User deposits `deposit_u64` USDC once into vault PDA and creates ticket `position_id` arming Offense (`YES`), Defense (`NO`), or Dual Stance (`YES + NO`) at chosen tier (`0..2`). Supports multiple independent tickets per wallet per event and across multiple isolated event vaults. Strictly rejected if `clock >= gicot_ts`.
4. `disarm_stance` — User cancels a specific `position_id` ticket and withdraws 100% of its `deposit_u64` cleanly while `clock < gicot_ts` (atomic reversibility before cutoff).
5. `sync_resolution` — Permissionless crank! Reads live `pm_amm_market` account bytes (`resolved == 1 && outcome_set == 1`), transitions `StanceMarket` atomically to `ActivatedYes` or `ActivatedNo`.
6. `settle_market` — Records post-event `settlement_price_e6` (from Pyth / Devnet oracle feed once `clock >= settlement_ts`) and transitions to `Settled`.
7. `claim_payout` — Transfers exact computed `payout_u64` (active PnL or 100% dead-branch refund) from vault PDA to user's USDC ATA and marks `claimed = true`.

---

## 4. Go Pricing, Keeper & Invariant Engine (`engine/`)

### 4.1 Core Packages
- `engine/pmamm/` — Fetches raw account bytes from Solana Devnet RPC (`getAccountInfo`), verifies 8-byte discriminators, decodes `Market` & `Pool`, reads `yes_reserve` & `no_reserve` SPL balances, and computes exact Gaussian implied probability $p(t) = \Phi((y-x)/L_{\text{eff}}(t))$ matching `EwanSpark/pmAMM`'s `invariant.rs`.
- `engine/pricing/` — Computes the **3-tier No-Arbitrage Conditional Forward Strikes**:
  - Given spot $S_0$, live $p = p(t) \in (0.05, 0.95)$, and event volatility move scale $\delta_k$ for tier $k \in \{\text{Safe}, \text{Fair}, \text{Aggressive}\}$:
    $$F_{\text{YES}, k} = S_0 \cdot \bigl(1 + (1 - p)\cdot \delta_k\bigr), \qquad F_{\text{NO}, k} = S_0 \cdot \bigl(1 - p\cdot \delta_k\bigr)$$
  - **Exact No-Arbitrage Identity Proof:**
    $$p \cdot F_{\text{YES}, k} + (1 - p) \cdot F_{\text{NO}, k} = S_0 \Bigl[p + p(1-p)\delta_k + (1-p) - p(1-p)\delta_k\Bigr] = S_0 \quad \forall\, p, \delta_k$$
  - Computes **Crowd-Tilt Bonus** (live effective leverage / matching efficiency boost when taking the scarce counterparty side of an imbalanced tier).
- `engine/invariants/` — **10,000-Run Randomized Property & Adversarial Stress Suite** (`go test -race -v ./...`):
  1. Exact micro-USDC conservation (`sum(payouts) <= sum(deposits)` and `vault_dust <= N_positions`).
  2. Zero negative equity / zero bad debt under ±99% post-event gap jumps.
  3. Dual-branch single-deposit mutual-exclusion solvency under both `YES` and `NO` realizations.
  4. Pre-news whipsaw invariance: 10,000 random pre-resolution crash paths (-12% to -75% fake rumors) produce strictly `0` drawdown on armed Stance positions while liquidating standard 5× perps.
  5. Exact no-arbitrage forward identity $|p F_{\text{YES}} + (1-p) F_{\text{NO}} - S_0| \le 2\text{ micro-USD}$.
- `engine/server/` — Lightweight HTTP + WebSocket API serving live Devnet `pm-AMM` odds, 3-tier strikes, Crowd-Tilt ratios, and the interactive `-12% Rumor Crash-Test` simulation stream to `app/`.

---

## 5. Build & Verification Toolchain

- **Solana / Anchor:** Compiled and tested inside **WSL2 Ubuntu 26.04 LTS** (`rustc`, Agave/Solana CLI, `anchor-cli 0.31.1`) targeting Solana Devnet.
- **Go Engine:** Built and race-tested natively on Windows (`go test -race ./...` + `go vet ./...`).
- **Frontend Cockpit:** Built with `Node v24` / `Vite` / `TypeScript` (`npm run build` + `tsc --noEmit`).
