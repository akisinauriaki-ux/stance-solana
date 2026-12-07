# Stance — 3-Minute Live S.T.A.R. Judge Demo Script

> **Structure:** Grounded in Nancy Duarte's *Resonate* sparkline contrast (`idea:resonate:p4:16`) and instant concrete mechanics (`idea:adams_dormans_game_mechanics:p3:69`).  
> **Final Recorded Master:** Founder-voiced 1080p demo `Stance_Demo_Final.mp4` (`2:56`) + verbatim subtitles `Stance_Demo_Final.vtt` showcasing the live deployed Slot `530208042` Devnet cockpit (`https://akisinauriaki-ux.github.io/stance-solana/`).  
> **Rule:** Zero slides. Live single-screen cockpit + live Solana Devnet `EwanSpark/pmAMM` + live transaction signature + live 10,000-run Go proof.

---

## Beat 1 (0:00 – 0:35) — The Pain (What Is)
- **Screen:** Stance single-screen cockpit loaded instantly in Interactive Mode (no wallet wall), showing live Devnet `EwanSpark/pmAMM` market (`"SOL Spot ETF Approved?"`, live Gaussian odds `p(t)`, SOL spot price `S_0`, and GICOT countdown).
- **Script:**
  > "Every trader knows this nightmare before a major catalyst like a SOL ETF decision or FOMC meeting: open a 5× Solana perp early, and a 5-minute fake rumor candle liquidates you *before* the real news drops. Wait for the news, and bots gap the market 15% before your click lands. Buy a binary prediction market share, and your upside is capped at \$1.
  > **Meet Stance** — Offense/Defense Event-Contingent Perps built directly on Solana's live `EwanSpark/pmAMM`."

## Beat 2 (0:35 – 1:35) — Dual Stance + The `-12%` Rumor Crash-Test (The Wow Moment)
- **Action 1:** Select **⚡ Dual Stance** (`\$500 USDC` single deposit, `5×`, **Fair** strike tier). Point to the **Poka-Yoke Preview Card** and **No-Arbitrage Curve** ($p F_{\text{YES}} + (1-p) F_{\text{NO}} = S_0$).
  > "With ONE \$500 deposit, I arm BOTH sides at once: **Offense** (`IF YES → 5× Long at \$196`) and **Defense** (`IF NO → 5× Capped Crash-Shield Short at \$172`). Because YES and NO are mutually exclusive, one deposit backs both — 2× capital efficiency, mathematically 100% solvent."
- **Action 2:** Click **`Arm Stance`** (signing live Devnet TX or instant Demo step).
- **Action 3:** Click **`▶ Run -12% Fake Rumor Drop`** on the right panel.
- **Visual Contrast:** The rival **Standard 5× Perp** card drops straight to `-\$500 (-100%)` and stamps bright crimson **`LIQUIDATED`**. Right next to it, **Stance** holds completely flat at **`\$500.00 (0.00% drawdown · ARMED & SAFE)`**.
  > "Watch what happens when a fake leak crashes SOL 12% ten minutes before the decision. A standard 5× perp is instantly liquidated — gone. Our Stance vault doesn't lose a single cent, because the position sleeps at zero risk until `pm-AMM` actually resolves on-chain."

## Beat 3 (1:35 – 2:30) — Live `EwanSpark/pmAMM` Resolution & 100% Dead-Branch Refund
- **Action 1:** Trigger live **`sync_resolution`** reading `EwanSpark/pmAMM` `Market` bytes (`EvWE8...75yV`) directly with zero fragile CPIs.
- **Action 2:** Show both outcomes interactively:
  - **Case A (`YES` wins, SOL rallies to `\$225`):** Offense `5× Long` activates cleanly at locked strike `F_YES` and pays out exact clamped micro-USDC profit from matched counterparty collateral; Defense branch vanishes cleanly.
  - **Case B (`NO` wins, user had Offense-only):** Dead branch refunds **100.00% of the \$500 USDC deposit** automatically; Defense Crash-Shield users collect their capped downside protection with zero margin calls.
- **Action 3:** Click the **Solana Devnet Explorer TX link** proving real on-chain execution (`initialize_market` → `arm_stance` → `sync_resolution` → `settle_market` → `claim_payout`).

## Beat 4 (2:30 – 3:00) — Engineering Depth & Close
- **Screen:** Highlight the live bottom telemetry strip & terminal proof:
  - Anchor `0.31.1` self-contained PDA vault (`~500 LOC`, zero external Perp DEX CPIs, direct `EwanSpark/pmAMM` Borsh verification + GICOT cutoff).
  - Go engine (`go test -race`) showing **10,000 / 10,000 randomized whipsaw & gap-jump runs passed** with **`\$0.000000` bad debt** and exact micro-USDC conservation.
- **Closing Line:**
  > "No pre-news liquidation. No wasted option premium. Two-times capital reuse on live Solana `pm-AMM`. **Don't guess the noise — pick your Stance.**"
