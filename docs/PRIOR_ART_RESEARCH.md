# Stance — Prior-Art Audit, Reactor Synthesis & 3-Method Crucible

> **Research Archive:** All 30 raw JSON artifacts from our C++20 Iron-56 Particle Reactor (220 unique compounds), 12-DB Forge, 11-Feature Red-Team, 3-Method Crucible, and 3-Seed Final Polish are archived verbatim in [`research/reactor/`](../research/reactor/).

---

## 1. Deep Prior-Art & Whitespace Audit (Solana + Global Perps / Prediction Markets)

Before locking **Stance**, we audited live protocols across Solana and EVM/Appchain ecosystems to ensure zero collision with existing hackathon winners or funded protocols:

| Protocol / Ecosystem | What It Does | Why **Stance** Sits in Open Whitespace |
| :--- | :--- | :--- |
| **Drift BET** (Solana) | Unified cross-margin account allowing users to post collateral across Drift Perps + Drift Prediction Markets simultaneously. | Cross-margining **does NOT prevent pre-news liquidation**: your perp is live *before* the catalyst resolves and still gets wiped out by fake-rumor stop-hunts. (Note: This is also why we did **not** lead with pure `C6_Combo_B` cross-margin netting, which collides mentally with Drift BET.) |
| **Senthos** (Solana Colosseum Cohort 5) | Portfolio-level risk & cross-margin engine across Solana DeFi venues. | Focuses on portfolio margining across active positions; does **not** implement GICOT-locked event-contingent activation, 1-deposit mutual-exclusion Offense/Defense reuse, or dead-branch full refunds. |
| **MetaDAO** (Solana) | Futarchy governance using conditional *spot* AMM pools (`pTOKEN` / `fTOKEN`) that revert spot swaps if a DAO proposal fails. | Governance spot-token swaps only — **no leveraged perps**, no capped crash-shield shorts, no `pm-AMM` Gaussian probability pricing, and no continuous event catalyst markets for SOL/BTC traders. |
| **EwanSpark / `pmAMM`** (Solana Devnet, `$PREDICT Spark`) | Live Paradigm Gaussian `pm-AMM` implementation on Solana Devnet (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`). | Binary `YES/NO` prediction AMM only (`\$0` or `\$1`). **Stance builds directly on top of it** as a zero-CPI consumer, turning binary `pm-AMM` odds and resolution into leveraged Offense/Defense perps. |
| **Polymarket / Kalshi / Limitless / Coinbase X:PM** | Binary event contracts (capped `\$1` payout). | Zero leveraged spot exposure post-resolution; paying for a binary share never gives you a 5× SOL perp triggered at a locked conditional forward strike. |
| **Hyperliquid HIP-4 / Bench / Cesto** | Outcome markets / event-linked derivatives experiments. | None combine **Solana `pm-AMM` live Gaussian pricing**, **1-deposit Offense (`YES`) + Defense (`NO`) mutual-exclusion reuse**, **Roth 3-tier no-arbitrage strikes**, and **100% automatic dead-branch refund** with zero pre-news liquidation. |

---

## 2. IdeaGen C++20 Iron-56 Reactor & 11-Winner Red-Team Scorecard

Across **220 unique compounds** (Batch 0 + 8 Pauli-excluded runs), 11 atomic winners passed Stage-2 12-DB Forge and underwent individual adversarial red-teaming ([`solana_11_redteam_scorecard.json`](../research/reactor/solana_11_redteam_scorecard.json)):

### Classification Verdict

| ID | Candidate Mechanism | Class | Verdict | Avg Score | Fate in **Stance** |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **`W08`** | **GICOT-Locked Event-Contingent Perps** | **CORE** | CURABLE | **9.22** | **Primary Engine (Offense YES + GICOT + Dead-Branch Refund)** |
| **`W11`** | **1-Click Fixed-Cost Zero-Margin-Call Event Shield** | **ARMOR** | CURABLE | **8.10** | **Symmetric Half (Defense NO Capped Crash-Shield Short)** |
| `W01` | Truncated Multilateral Netting (`K <= 4` Perps × `pm-AMM`) | CORE | CURABLE | 8.60 | Deferred — higher Anchor slip risk & collides mentally with Drift BET / Senthos |
| `W06` | Holonic Two-Way-Door Scalar `pm-AMM` | CORE | CURABLE | 8.50 | Deferred — misses the Perps half of hackathon brief |
| `W02` | Advance-Preference Liquidation Clearinghouse | CORE | CURABLE | 8.40 | Deferred — weak `$PREDICT Spark` `pm-AMM` synergy |
| `W04` | 3-Slot Kinetic Proofreading Gate (`S0→S1→S2`) | ARMOR | CURABLE | 8.00 | **Optional Day-4 Stretch (~60 LOC)** strictly after core Devnet + UI are green |
| `W07` | Dual-Lane Anti-Toxic Batch Router + Agent Fuse | ARMOR | CURABLE | 7.80 | Out of scope (CONWIP discipline) |
| `W10` | Expiry Stock-Buffer Rollover | ARMOR | CURABLE | 7.10 | Out of scope (CONWIP discipline) |
| `W03` | Camouflaged Dual-Chamber Reserve + Ruin Floor | **KILL** | **FATAL** | 5.60 | **KILLED:** Public Solana PDA exposes reserves; commit-reveal invites free-option griefing |
| `W05` | Funding-Recycled Own-Default Solvency Market | **KILL** | **FATAL** | 5.70 | **KILLED:** Fatal wrong-way risk & moral-hazard self-bankruptcy spiral |
| `W09` | Uncertainty-Decoupled Reputation Margin | **KILL** | **FATAL** | 5.40 | **KILLED:** 64-wallet Sybil farming & uncollectible undercollateralized default |

---

## 3. 3-Method Crucible Selection (`idea_crucible_types.py`)

We evaluated 6 finalists (`C1_W08_Pure`, `C2_W01_Pure`, `C3_W06_Pure`, `C4_W02_Pure`, `C5_Combo_A = W08 + W11`, `C6_Combo_B = W01 + W04`) across 3 orthogonal decision criteria ([`solana_3method_champions.json`](../research/reactor/solana_3method_champions.json)):

1. **Method 1 — Condorcet 3-Seat Committee (`systems / founder / stage`):**
   - **Winner:** **`C5_Combo_A` (`Stance`)** — unbeaten 5–0 pairwise (`judge_top_box = 9.70`, `judge_founder = 9.433`, `judge_systems = 8.767`, `host_superpower = 9.30`, `afternoon_rebuild = 9.10`).
2. **Method 2 — Wald Maximin Safe-Floor (Worst-Dimension + CONWIP Slip Penalty):**
   - **Winner:** `C1_W08_Pure` (`7.025`), closely followed by **`C5_Combo_A`** (`6.473`, lowest max regret `0.90`, `wald_min_floor = 8.10`). Combining Offense (`W08`) and Defense (`W11`) inside a **single unified PDA vault** eliminates `C5_Combo_A`'s scope penalty (`<= 600 LOC`).
3. **Method 3 — Ergodic / Convexity EV Barbell:**
   - **Winner:** **`C5_Combo_A` (`Stance`)** — highest `moonshot_barbell_score = 93.36`, highest `convexity_score = 90.46`, highest balanced EV (`\$5,089.74`), moonshot EV (`\$6,227.69`), and Day-8 grant EV (`\$10,779.48`).

---

## 4. Final 3-Seed Deep Polish (`stance_3seeds_sweep10_sparks.json`)

After locking `Stance`, we ran one final 10-seed barbell sweep over `Stance`'s 3 deepest mechanism tensions, unlocking **3 Iron-56 Valence-Locked Sparks** (peak voltages `4.40`, `4.34`, `4.33`) built straight into the final spec:

| Spark | Voltage | Reactor Mechanism | Direct Feature in **Stance** |
| :--- | :---: | :--- | :--- |
| **Spark #1** (`stance_2_strike_clearing`, `9f9b9282c89ae42b`) | **4.3971** | GICOT (`red_team_zenko:p1:29`) + Preference List Truncation (`roth_who_gets_what:p4:46`) | **Hard GICOT Cutoff + 3 Discrete Pre-Computed Strike Tiers** (*Safe / Fair / Aggressive*) instead of a fragmented orderbook |
| **Spark #2** (`stance_2_strike_clearing`, `cc7c479b12c7fb81`) | **4.3436** | Poka-Yoke Source Inspection (`shingo_zero_qc_poka_yoke:p2:19`) + Honeybee Waggle-Dance Desirability (`seeley_honeybee_democracy:p3:15`) | **Plain-English Poka-Yoke Pre-Sign Outcome Card + Live Crowd-Tilt Bonus Bar** visually balancing the counterparty pool |
| **Spark #3** (`stance_1_dead_branch_cap`, `5c06a52ac9485130`) | **4.3287** | FVA Two-Way Netting Compression (`gregory_xva_challenge:p5:54`) + Competitive Exclusion Cap (`meadows_thinking_in_systems:p4:15`) | **1-Deposit Dual-Branch Reuse:** One USDC deposit simultaneously arms BOTH Offense (`YES`) and Defense (`NO`) with 100% mathematical solvency (`2×` capital efficiency) |
