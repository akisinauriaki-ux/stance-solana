# Stance — Grounded UI/UX Blueprint

> **Grounded via `principal-brain` (`ui_fe` DB):** Every layout, color, typography, and numeric choice below maps directly to verified design principles.

---

## 1. Visual Design System & Semantic Color Palette

Grounded in [`ui_fe:ui:03_information_dashboard_design:decisions:10`], [`ui_fe:ui:24_visualization_analysis_design:decisions:32`], and [`ui_fe:ui:refactoring_ui:disagreements:2`]:
- **Canvas:** Calm, high-contrast neutral dark-slate (`#0B111B` base, `#111927` elevated card, `#1E293B` 1px crisp borders) so color carries **pure semantic meaning** — zero neon rainbow gradients.
- **⚔️ Offense (`YES` → Leveraged Long):** **Emerald-Teal** (`#14B8A6` primary, `#0F766E` deep surface tint, `#5EEAD4` highlight) — distinct from standard retail lime-green, crisp and colorblind-safe.
- **🛡️ Defense (`NO` → Capped Crash-Shield Short):** **Nordic Cobalt-Indigo** (`#3B82F6` primary, `#1D4ED8` deep surface tint, `#93C5FD` highlight) — conveys protection and calm stability, NOT "danger/loss".
- **⚡ Dual Stance (1-Deposit Reuse):** Split Emerald-Teal / Nordic Cobalt badge showing **2× Capital Reuse Active**.
- **🚨 Rival Standard Perp Liquidation ONLY:** **Crimson** (`#DC2626` / `#EF4444`) is strictly reserved for the competitor Standard 5× Perp **LIQUIDATED** stamp during the `-12% Pre-News Rumor Crash-Test`, creating instant pre-attentive visual contrast.
- **Primary Action Discipline ([`ui_fe:ui:refactoring_ui:decisions:20`]):** Strictly **ONE** high-prominence solid primary CTA on the entire screen (`Arm Stance`). Secondary controls (Demo/Devnet switch, Reset, Rumor Replay) use low-emphasis ghost/outline styling.

---

## 2. Typography & Numeric Discipline

Grounded in [`ui_fe:ui:03_information_dashboard_design:laws_and_mechanics:16`] and [`ui_fe:fe:flanagan_js_definitive_guide_6e:decisions:0`]:
- **Headings / UI:** Clean geometric sans (`Inter` / `Plus Jakarta Sans`).
- **All Prices, Strikes, Probabilities, Balances, Countdowns:** Monospace with `font-variant-numeric: tabular-nums` (`JetBrains Mono`) so live WebSocket/RPC ticks never jitter horizontally.
- **Client-Side Financial Math:** **100% `BigInt` scaled micro-USDC (`10^6`)** — zero IEEE-754 floating-point drift when displaying strikes, deposits, refunds, or payouts.

---

## 3. Single-Screen 3-Zone Cockpit Wireframe

Grounded in [`ui_fe:ui:03_information_dashboard_design:patterns:12`] (single-screen scannable dashboard, zero tab hunting) and [`ui_fe:ui:15_about_face_4e:templates:16`] (zero-wall interactive first run):

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  STANCE   │ Vault Switcher: [● SOL Spot ETF 64%] [FOMC Cut 52%] [Firedancer] │
│           │ Available USDC: $1,000  │  SOL Spot: $184.50 │ GICOT: 02:14:09  │
│           │ [ ● Interactive Demo | Devnet Wallet ]         [Connect Wallet] │
├───────────────────────────────────────┬──────────────────────────────────────┤
│  ZONE 1: ARM YOUR STANCE (Left 42%)   │  ZONE 2: LIVE MARKET & PROOF (58%)  │
│                                       │                                      │
│  [ ⚔️ Offense ] [ 🛡️ Defense ] [ ⚡ Dual ] │  [A] NO-ARBITRAGE FORWARD CURVE     │
│                                       │      Interactive SVG chart showing   │
│  Ticket Deposit:  [ $300 ] (25|50|Max)│      p(t) from live pm-AMM Pool &    │
│  (Dual Stance reuses $300 on YES+NO!) │      F_YES / S_0 / F_NO strikes     │
│                                       │      (p*F_YES + (1-p)*F_NO = S_0)    │
│  Leverage:  [ 2x ] [ 3x ] [ 5x ]      │                                      │
│                                       │  [B] -12% PRE-NEWS RUMOR CRASH-TEST  │
│  Strike Tier (Roth 3-Tier Truncation):│      [ ▶ Run -12% Fake Rumor Drop ]  │
│  [ Safe $191 ] [ Fair $196 ] [ Aggr ] │      ┌──────────────┬──────────────┐ │
│                                       │      │ Std 5x Perp  │ Stance 5x    │ │
│  Crowd-Tilt Bonus Bar (Waggle Signal):│      │ -$300 (-100%)│ $0 (0% Risk) │ │
│  █████░░░░░  +18% Match Efficiency    │      │ LIQUIDATED!  │ ARMED & SAFE │ │
│                                       │      └──────────────┴──────────────┘ │
│  ┌──────────────────────────────────┐ │                                      │
│  │ POKA-YOKE PLAIN-ENGLISH PREVIEW  │ │  [C] YOUR ARMED STANCES & SETTLEMENT │
│  │ • Before news: 0% liquidation    │ │      Multi-Vault / Multi-Ticket List │
│  │ • If YES: 5x Long wakes @ $196   │ │      • #0 SOL ETF · Dual · Fair $300 │
│  │ • If NO:  5x Shield wakes @ $172 │ │      • #1 SOL ETF · Off  · Aggr $200 │
│  │ • Dead branch: 100% auto-refund  │ │      • #0 FOMC    · Def  · Safe $150 │
│  └──────────────────────────────────┘ │      [ Resolve YES ] [ Resolve NO ]  │
│                                       │      Live SOL slider + Vault Ledger  │
│        [   ARM STANCE ($300)   ]      │  Footer Strip: 10,000/10,000 Go      │
│                                       │  Conservation Proofs PASSED · pm-AMM │
└───────────────────────────────────────┴──────────────────────────────────────┘
```

---

## 4. Non-Negotiable UX Rules (Judge-First Design)

1. **Zero-Wall Instant Interaction:** Judges opening the URL immediately land in **Interactive Demo Mode** pre-loaded with live Devnet `pm-AMM` odds and a simulated `\$1,000` USDC bankroll — zero "Connect Wallet to see the app" wall! One toggle switches straight to **Live Devnet Wallet** (Phantom / Solflare) to sign real Anchor transactions.
2. **Multi-Vault & Multi-Ticket Bankroll Allocation:** Top vault switcher lets traders allocate their USDC bankroll across multiple isolated `EwanSpark/pmAMM` event vaults (*SOL Spot ETF*, *FOMC Rate Cut*, *Firedancer v1*) and stack multiple `position_id` tickets at different strike tiers within the same event — while clearly showing remaining unallocated USDC and isolated per-vault collateral solvency.
3. **Poka-Yoke Pre-Sign Card ([`shingo_zero_qc_poka_yoke:p2:19`]):** Before clicking `Arm Stance`, the user sees exact, human-readable dollar scenarios (*"If Fake Rumor drops SOL -12% before news → You lose \$0"* / *"If YES passes and SOL hits \$225 → You earn +\$370"* / *"If NO hits (Offense only) → \$300 refunded 100%"*).
4. **Interactive SVG/D3 Micro-Visualizations ([`ui_fe:fe:wattenberger_fullstack_d3:decisions:16`]):**
   - **Chart 1:** Live No-Arbitrage Conditional Strike Curve — hovering or sliding `pm-AMM` probability $p(t)$ moves $F_{\text{YES}}$ and $F_{\text{NO}}$ in real time while proving $p F_{\text{YES}} + (1-p) F_{\text{NO}} = S_0$ visually.
   - **Chart 2:** Side-by-side **Pre-News Rumor Crash-Test** — one click injects a realistic `-12%` pre-announcement rumor candle. The rival Standard 5× Perp equity line crashes to zero with a crimson **LIQUIDATED** stamp, while Stance's equity stays completely flat (`\$300.00`, **0% drawdown**) until real `pm-AMM` resolution!
5. **Live Proof Badge:** Bottom telemetry bar displays real verified stats: `pm-AMM Program: EvWE8...75yV` · `Go Stress Suite: 10,000/10,000 Invariants PASSED` · `Max Vault Bad Debt: $0.000000`.
