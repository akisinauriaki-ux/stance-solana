# Stance — Offense / Defense Event-Contingent Perps on Solana

> **Pick your Stance:** **Offense** (`YES` → Leveraged Long) or **Defense** (`NO` → Capped Crash-Shield Short) — powered by live Solana `EwanSpark/pmAMM`, with **1-deposit dual-branch reuse**, **3-tier no-arbitrage strikes**, **GICOT cutoff lock**, and **100% automatic refund on the dead branch**.

**Target Hackathon:** Solana Foundation — Perps & Prediction Markets Hackathon (`https://hackathons.solana.com`)  
**Submission Deadline:** Tuesday, December 8, 2026 · 4:00 PM EST (21:00 UTC / Dec 9 01:00 GET)  
**Prize Pool:** \$51,000 (\$50,000 Solana Foundation Main Track + \$1,000 `$PREDICT Spark` pm-AMM Sponsor Bounty)  
**Live Devnet Dependency (`EwanSpark/pmAMM`):** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` (Anchor `0.31.1`)

---

## The 10-Second Problem & Wedge

Before a major binary catalyst (ETF decision, FOMC rate cut, Firedancer release), traders face a broken choice:
1. **Open a standard Solana perp early** → get wicked out and **liquidated by fake rumors before the news even drops**.
2. **Wait for the news** → get front-run by bots after the **15% instant gap candle**.
3. **Buy a binary prediction market share** → collect a capped binary payout and miss the **leveraged spot move**.

**Stance** eliminates the pre-news whipsaw completely. You lock **one USDC deposit** before the **GICOT cutoff** and pick your **Stance**:
- **⚔️ Offense (`IF YES → 5× Long`):** Your leveraged long stays **dormant with 0% pre-news drawdown** until the live Solana `pm-AMM` market resolves `YES`. If `NO`, your deposit refunds 100% automatically.
- **🛡️ Defense (`IF NO → Capped Crash-Shield Short`):** Your downside hedge activates **only if the bad outcome hits** (`NO`), capping your maximum cost to your locked deposit with zero margin calls. If `YES`, your deposit refunds 100% automatically.
- **⚡ Dual Stance (1-Deposit Reuse):** Because `YES` and `NO` are mutually exclusive, a single USDC deposit can arm **both** your `YES` Offense plan and your `NO` Defense plan simultaneously — **2× capital efficiency, mathematically 100% solvent**.
- **🗂️ Multi-Vault & Multi-Ticket Allocation:** Spread your USDC bankroll across multiple isolated `EwanSpark/pmAMM` event vaults (*SOL Spot ETF*, *FOMC Rate Cut*, *Firedancer v1*) and open multiple `position_id` tickets at different strike tiers within the same event — with strict cross-vault solvency isolation.

---

## Architecture at a Glance (3-Layer Hybrid Stack)

| Layer | Stack | Responsibility | Scope Budget |
| :--- | :--- | :--- | :--- |
| **1. On-Chain Vault** | Rust / Anchor `0.31.1` (`programs/stance/`) | Self-contained PDA vault (`StanceMarket`, `StancePosition`), direct zero-CPI Borsh read of live Devnet `EwanSpark/pmAMM` `Market` & `Pool`, GICOT cutoff, 1-deposit dual-branch escrow, 100% dead-branch refund, integer micro-USDC (`10^6`) clamped PnL conservation | `<= 600 LOC` |
| **2. Pricing, Keeper & Proof Engine** | Go (`engine/`) | Live Solana Devnet `pm-AMM` Gaussian probability $p(t) = \Phi((y-x)/L_{\text{eff}})$ + Pyth spot $S_0$, 3-tier no-arbitrage conditional forward strike solver ($p F_{\text{YES}} + (1-p) F_{\text{NO}} = S_0$), Crowd-Tilt bonus calculator, REST/WS feed, and **10,000-run conservation & whipsaw fuzz verifier** (`go test -race`) | Modular Go packages |
| **3. Single-Screen Cockpit** | TypeScript / React / Vite / SVG (`app/`) | Zero-wall interactive Demo + Devnet switch, Offense (Emerald-Teal) / Defense (Nordic Cobalt) / Dual Stance selector, 3-tier strike buttons, Poka-Yoke plain-English outcome card, live no-arbitrage curve, and side-by-side **-12% Pre-News Rumor Crash-Test** | Single-screen cockpit |

---

## Repository Map

```text
05_Solana-Stance/
├── README.md                          # Project overview & quickstart
├── stage0_seed.json                   # Principal Brain Stage-0 locked handoff seed
├── .brain_contract.json               # Principal Brain stage-gate & invariant contract
├── docs/
│   ├── PRODUCT_SPEC.md                # Reframing, PR/FAQ, non-goals, economics, citations
│   ├── ARCHITECTURE.md                # Anchor PDAs, pm-AMM offsets, Go math & invariants
│   ├── UI_UX_BLUEPRINT.md             # Grounded UI-FE design system & cockpit wireframe
│   ├── PRIOR_ART_RESEARCH.md          # Competitive audit + Reactor Red-Team + 3-Method Crucible
│   └── DEMO_SCRIPT_3MIN.md            # Beat-by-beat 3-minute S.T.A.R. live judge demo
├── research/
│   ├── reactor/                       # 30 raw JSON artifacts (220 compounds, Forge, Red-Team, 3-Method)
│   └── pm_amm_reference/              # Verbatim Anchor source of EwanSpark/pmAMM (Devnet)
├── programs/stance/                   # Rust / Anchor 0.31.1 on-chain vault (WSL2 Ubuntu build)
├── engine/                            # Go live pm-AMM reader, strike solver, 10k-run invariant suite
├── app/                               # React + TypeScript + Vite single-screen cockpit
└── tests/                             # End-to-end Anchor Devnet & integration tests
```

---

## Key Invariants (Non-Negotiable)

1. **Zero Pre-Event Liquidation:** Before `pm-AMM` resolution, spot price volatility (even a -50% fake rumor candle) causes **0% drawdown** on armed Stance positions.
2. **100% Solvency & Exact Lamport Conservation:** Every active leveraged leg is strictly 100% backed by locked counterparty collateral (`sum(withdrawals) == sum(deposits)` down to the single micro-USDC; max loss is clamped to locked deposit — zero bad debt).
3. **No-Arbitrage Conditional Strike Consistency:** Quoted strikes strictly satisfy $p(t) \cdot F_{\text{YES}} + (1 - p(t)) \cdot F_{\text{NO}} = S_0$ across all 3 pre-computed strike tiers (*Safe / Fair / Aggressive*).
4. **Mutual-Exclusion Dual-Branch Safety:** A single USDC deposit backing both `YES` and `NO` branches can activate at most one branch at resolution, leaving the vault strictly solvent in every binary outcome.
5. **GICOT Cutoff Enforcement:** No position can arm or edit its strike after `gicot_ts < pm_amm_market.resolution_time`, preventing last-second asymmetric sniper dilution.
