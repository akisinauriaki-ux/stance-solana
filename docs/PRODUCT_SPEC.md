# Stance — Product Specification & Reframing (Pre-Code Locked)

> **Status:** LOCKED PRE-CODE SPEC · **Date:** December 2, 2026  
> **Implemented Build:** See [docs/ARCHITECTURE.md](ARCHITECTURE.md) and [docs/DEVNET_DEPLOYMENTS.md](DEVNET_DEPLOYMENTS.md) for the final hardened Slot `530208042` Anchor program (`1,266` LOC, Pyth `PriceUpdateV2`, `expire_market` escape hatch, live Devnet TXs).  
> **Target Track:** Solana Foundation Perps & Prediction Markets Hackathon (\$50k Main Track + \$1k `$PREDICT Spark` pm-AMM Bounty)

---

## 1. Plain-English Value Proposition & Reframing

### The Category Reframing
Per [`dunford_obviously_awesome:p1:39`] and [`dunford_obviously_awesome:p2:48`], a new derivative primitive must anchor to a familiar high-pain job rather than inventing opaque quant jargon. **Stance** is positioned as:

> **Category Anchor:** *Event-Contingent Perps & Crash-Shields on Solana*  
> **One-Line Hook:** *Pick your **Stance** before the news drops: **Offense** (`YES` → Leveraged Long) or **Defense** (`NO` → Capped Crash-Shield Short) — zero pre-news liquidation, 1-deposit reuse on both outcomes, and 100% automatic refund if your branch doesn't happen.*

### Why "Offense + Defense" in One App Works (Not a Contradiction)
During our 3-method Crucible and Red-Team audit, we tested whether *If-Then Leveraged Long* (`W08`) and *1-Click Fixed-Cost Event Shield* (`W11`) conflicted. They do **not** conflict — they are **symmetric halves of the exact same vault invariant**:
- **Offense (`IF YES → Long`):** Bullish directional leverage that only wakes up when the catalyst actually passes.
- **Defense (`IF NO → Capped Short Shield`):** Protective downside insurance that only wakes up if the catalyst fails, with max cost strictly capped at the locked deposit (zero margin calls).
- **Dual Stance (`BOTH` on 1 Deposit):** Because `YES` and `NO` can never happen at the same time, **the same \$500 USDC deposit** can arm both Offense (`IF YES → 5× Long`) and Defense (`IF NO → 5× Crash-Shield Short`) simultaneously. One branch activates and trades; the dead branch disappears cleanly.
- **Multi-Vault & Multi-Ticket Bankroll Allocation:** Every `EwanSpark/pmAMM` catalyst gets its own strictly isolated vault (*SOL Spot ETF*, *FOMC Rate Cut*, *Firedancer v1*), and each wallet can open multiple `position_id` tickets inside the same event (e.g., splitting \$500 across *Safe* and *Aggressive* strike tiers). Capital reuses across `YES` + `NO` *inside* one event, and strictly partitions *across* different events so cross-event correlation can never breach vault solvency.

This directly eliminates the core psychological friction in crypto event trading ([`mkt:alchemy:template:2`], [`mkt:decoded:rule:0`]): traders hate paying unrecoverable option premiums or getting stopped out by fake rumors before a catalyst.

---

## 2. Internal PR / FAQ (Working Backwards)

### Press Headline
**Stance Launches on Solana Devnet: Trade Catalyst News with 5× Leverage or Capped Downside Insurance — Without Ever Getting Liquidated by Pre-News Rumors**

### Subheadline
Built directly on Solana's live Gaussian `pm-AMM` (`EwanSpark/pmAMM`), Stance introduces 1-deposit Offense/Defense conditional perps with 3-tier no-arbitrage strikes and 100% automatic dead-branch refunds.

### Core FAQ
1. **Why can't I just use Drift, Jupiter Perps, or Polymarket?**
   - **Drift / Jupiter Perps:** Active *immediately* before the news. A 10-minute fake ETF leak or whale stop-hunt liquidates a 5× long before the real verdict arrives.
   - **Polymarket / Kalshi / `pm-AMM` alone:** Pays a capped binary `\$1.00` payout on `YES/NO`, giving zero leveraged spot exposure to the post-news SOL/BTC breakout.
   - **Stance:** Bridges both markets natively. Your perp sleeps at **0% risk** until `pm-AMM` resolves on-chain, then atomically activates at your locked conditional strike — or refunds 100% of your USDC if the wrong outcome prints.
2. **Wait — isn't this a free option? Who takes the other side?**
   - **No free option.** Every Stance position is backed **100% by peer-matched / vault-locked counterparty collateral** deposited *before* the **GICOT cutoff** (`gicot_ts`), and priced along the **no-arbitrage conditional forward curve**:
     $$p(t) \cdot F_{\text{YES}} + (1 - p(t)) \cdot F_{\text{NO}} = S_0$$
   - Because the `YES` forward strike $F_{\text{YES}}$ prices in the expected post-YES jump (and $F_{\text{NO}}$ prices in the expected post-NO drop), counterparties earn fair market-clearing odds and a live **Crowd-Tilt Bonus** whenever one side crowds.
3. **Why does Stance use `EwanSpark/pmAMM` specifically?**
   - `EwanSpark/pmAMM` (deployed live on Devnet at `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) implements Paradigm's Gaussian prediction-market AMM with dynamic time-decaying liquidity $L_{\text{eff}}(t) = L_0\sqrt{(T-t)/(T-t_0)}$. Reading its live on-chain `Market` resolution and `Pool` reserves gives Stance **continuous, manipulation-resistant implied probability $p(t)$** and **trustless on-chain resolution** with zero manual admin bridges.
4. **Why only 3 strike tiers (*Safe / Fair / Aggressive*) instead of an open orderbook?**
   - Grounded in Alvin Roth's *Preference List Truncation* (`roth_who_gets_what:p4:46`, Reactor Spark #1 `V=4.40`): arbitrary custom strikes fragment liquidity into 50 thin buckets. Truncating to **3 clean pre-computed tiers** concentrates bilateral matching depth and reduces user decision time to under 5 seconds.
5. **What prevents someone from sniping at the last second before news leaks?**
   - Grounded in *Good Idea Cut Off Time (GICOT)* (`red_team_zenko:p1:29`): every `StanceMarket` enforces a hard on-chain `gicot_ts < resolution_time` lock. After GICOT, no new conditional strikes can enter or modify the pool; only existing matched positions await resolution.

---

## 3. One Metric That Matters (OMTM) & Hackathon Judge Scorecard Targets

- **OMTM:** *Zero-Bad-Debt Matched Conditional Volume* — specifically, **100.00% lamport conservation across 10,000 randomized whipsaw & gap-jump simulations** + **live Devnet round-trip proof** (Arm → Pre-News -12% Rumor Crash with 0% drawdown → Live `pm-AMM` Resolution → Atomic Activation / 100% Dead-Branch Refund → PnL Settlement).
- **Judge Alignment:**
  - **Solana Foundation / Phoenix Trade Judges:** Self-contained, clean, audited-grade Anchor state machine (`<= 600 LOC`), zero mock-only vaporware, crystal-clear capital efficiency (`2×` dual-branch reuse), exact integer conservation math.
  - **`$PREDICT Spark` (`pm-AMM`) Bounty Judge:** Deep, load-bearing integration with live Devnet `EwanSpark/pmAMM` (`Market` + `Pool` Gaussian invariant $P = \Phi((y-x)/L_{\text{eff}})$).

---

## 4. Explicit Non-Goals (CONWIP Discipline — Strictly Out of Scope)

To guarantee a rock-solid, zero-bug Devnet launch before Dec 8, 2026:
1. **NO external Perp DEX CPIs** (no Drift/Jupiter/Phoenix CPI dependency hell or Anchor version mismatch). Stance's own PDA vault settles the conditional leveraged payoff cleanly with clamped peer collateral.
2. **NO multi-asset cross-margin polytopes (`2^K`) or funding-rate engines.** Crowd-Tilt Bonus + 3 truncated strike tiers balance the book cleanly without funding complexity.
3. **NO arbitrary custom strike inputs or orderbook matching engine.** Strictly 3 discrete strike tiers per side.
4. **NO ZK/TEE hidden pools (`W03` — killed)**, **NO own-default solvency markets (`W05` — killed)**, **NO undercollateralized reputation leverage (`W09` — killed)**.
5. **Optional Day-4 Stretch ONLY:** 3-slot biological Kinetic Proofreading (`S0 → S1 → S2`, ~60 LOC) on post-activation liquidation — built *only after* core Devnet deployment, Go 10k-run proofs, and UI cockpit are 100% green and verified.

---

## 5. Verified Research Citations

| Principle | Verified Corpus ID | Application in Stance |
| :--- | :--- | :--- |
| Category anchor & crisp naming | `dunford_obviously_awesome:p1:39`, `p2:48`, `p3:15`, `p5:36`, `p5:43`, `positioning:playbook:5` | Locked name **Stance**; Offense/Defense frame over raw quant derivative jargon |
| Psychological friction removal | `mkt:alchemy:template:2`, `mkt:decoded:rule:0` | Zero pre-news liquidation + 100% dead-branch refund removes "wasted premium" fear |
| GICOT anti-sniper cutoff | `red_team_zenko:p1:29` | Hard on-chain `gicot_ts` lock before resolution |
| Preference list truncation | `roth_who_gets_what:p4:46` | 3 clean strike tiers (*Safe / Fair / Aggressive*) concentrate matching depth |
| Poka-Yoke mistake-proofing | `shingo_zero_qc_poka_yoke:p2:19` | Plain-English exact-dollar preview card before wallet signature |
| Waggle-dance desirability signal | `seeley_honeybee_democracy:p3:15` | Live Crowd-Tilt Bonus bar visually recruits the scarce counterparty side |
| Dramatic S.T.A.R. contrast | `idea:resonate:p4:16`, `idea:adams_dormans_game_mechanics:p3:69` | Side-by-side -12% rumor whipsaw crash-test vs. Standard 5× Perp |
