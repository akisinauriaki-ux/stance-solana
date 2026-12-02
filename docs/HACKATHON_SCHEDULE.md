# Stance — Solana Hackathon Rules, Git Hygiene & Day-by-Day Schedule

> **Hackathon:** Solana Foundation — Perps & Prediction Markets (`https://hackathons.solana.com`)  
> **Official Build Window:** **Tue Dec 1, 2026 → Tue Dec 8, 2026 · 4:00 PM EST (21:00 UTC / Wed Dec 9 01:00 AM GET)**  
> **Judging Period:** Dec 8 – Dec 15, 2026  
> **Prize Pool:** \$51,000 (\$50,000 Main Track across 6 winners: \$9.9k / \$9k / \$8.5k / \$8k / \$7.5k / \$7.1k + \$1,000 `$PREDICT Spark` pm-AMM Sponsor Bounty)

---

## 1. Official Rules & GitHub Hygiene Checklist

| Rule | Official Requirement | Our Compliance Plan |
| :--- | :--- | :--- |
| **When to build?** | Active window is **Dec 1 → Dec 8, 2026**. We are currently on **Day 2 (Dec 2)** — green light to build right now! | Every line of code and every Git commit falls cleanly inside Dec 2–8. |
| **Commit cadence (Don't dump at once!)** | Judges inspect GitHub history to verify genuine hackathon build progress and engineering rigor. | Push **2–3 small, clean, logical milestone commits per day** across Dec 2 → Dec 8 (never one giant last-hour dump). |
| **Public Repo Cleanliness** | Must be **Public** before submission with working build/test instructions. | Keep `.gitignore` strict: **exclude** `research/reactor/`, `.brain_contract.*`, `stage0_seed.json`, `target/`, `node_modules/`, and **never** commit Solana keypairs (`*.json` wallets) or `.env`. |
| **Working Product > Slides** | Judges explicitly reward live working code + on-chain Devnet transactions over whitepapers/pitch decks. | Ship live Solana Devnet Anchor program + live hosted frontend URL + zero-wall interactive Demo & Devnet Wallet modes. |
| **`$PREDICT Spark` Bounty Rule** | Highest weight on **real on-chain metrics** (Devnet markets/trades/volume using `pm-AMM`) + deep technical justification of why Gaussian `pm-AMM` beats CPMM/orderbooks. | Bind directly to live Devnet `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`, execute real end-to-end Devnet transactions across multiple wallets/vaults, and surface real Explorer TX links. |
| **Demo Video Limit** | **Strictly under 3 minutes** (target **2:30–2:45**); jump into the live app within the first **15 seconds**. | Record live screen walkthrough following `docs/DEMO_SCRIPT_3MIN.md` (zero intro slide deck). |
| **Portal Edits** | You can register early and edit links/details on `hackathons.solana.com` until Dec 8 21:00 UTC. | Register on `hackathons.solana.com` **today/tomorrow**, submit draft early on **Dec 7**, polish & lock final links **6+ hours before deadline** on **Dec 8**. |

---

## 2. Day-by-Day Build & Git Push Schedule (Tbilisi Time · UTC+4)

### Day 2 — Wed, Dec 2 *(Today — Foundation & Mathematical Proof)*
- **Build:**
  - Initialize Git repo + clean `.gitignore` + `LICENSE` (MIT).
  - Finalize Go `engine/` (`pmamm`, `pricing`, `vaultsim`) + 10,000-run conservation & multi-ticket invariant tests (`go test -race`).
  - Register your team/profile on `https://hackathons.solana.com` and create the public GitHub repository (`stance-solana` or `stance`).
- **Git Commits to Push Today (2 clean commits):**
  1. `docs: initialize Stance architecture, product spec, and pm-AMM integration blueprint`
  2. `feat(engine): add EwanSpark pm-AMM Borsh decoder, 3-tier no-arb solver, and 10k-run conservation proofs`

### Day 3 — Thu, Dec 3 *(On-Chain Rust / Anchor `0.31.1` Vault)*
- **Build (in WSL2 Ubuntu):**
  - Scaffold `programs/stance/` (`Anchor.toml`, `Cargo.toml`, `lib.rs`, `state.rs`, `math.rs`, `pm_amm_reader.rs`, `errors.rs`).
  - Implement all 7 instructions (`initialize_market`, `update_strikes`, `arm_stance`, `disarm_stance`, `sync_resolution`, `settle_market`, `claim_payout`) with multi-ticket `position_id`, 1-deposit Dual Stance reuse, GICOT cutoff, and zero-CPI `EwanSpark/pmAMM` verification (`<= 600 LOC`).
  - Write unit & local validator integration tests (`tests/stance.ts`) mirroring all Go conservation edge cases (including `$150 vs $1,000` Defense test, dead-branch 100% refund, GICOT rejection, double-claim rejection).
- **Git Commits to Push (2–3 commits):**
  1. `feat(program): implement Stance Anchor 0.31.1 vault state, zero-CPI pm-AMM reader, and checked conservation math`
  2. `feat(program): add multi-ticket arm/disarm, GICOT cutoff, resolution sync, and settlement claim instructions`
  3. `test(program): add Anchor integration tests for dual-branch reuse, dead-branch refund, and solvency bounds`

### Day 4 — Fri, Dec 4 *(Live Solana Devnet Deploy + Real On-Chain `pm-AMM` Proof + Go Live API)*
- **Build:**
  - Fund Devnet wallet (`solana airdrop 2`) and deploy `stance` program live to **Solana Devnet**.
  - Execute a **real end-to-end Devnet demo cycle** against `EwanSpark/pmAMM` (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) across multiple test wallets & vaults (including creating a live demo `pm-AMM` market we can resolve on-chain, plus reading live Devnet `FOMC` / `SOL $500` / `BTC 100k` markets!). Save every verified **Solana Explorer Devnet TX signature**.
  - Build Go `engine/server/` REST + WebSocket API polling live Devnet `pm-AMM` pools + serving strikes, Crowd-Tilt ratios, and live vault ledger.
  - Run `go_gate.py --profile strict` on `engine/`.
- **Git Commits to Push (2 commits):**
  1. `chore(deploy): deploy Stance Anchor program to Solana Devnet and verify live pm-AMM settlement flow`
  2. `feat(engine): add live Devnet pm-AMM poller and REST/WS API server with strict timeout guards`

### Day 5 — Sat, Dec 5 *(Single-Screen React + TypeScript Cockpit)*
- **Build:**
  - Build `app/` (`Vite + React + TypeScript`):
    - Top **Multi-Vault Switcher** (3 live Devnet `pm-AMM` vaults: SOL, FOMC, BTC) + available bankroll + Demo/Devnet Wallet toggle (zero wallet wall!).
    - Left Zone: **Offense (Emerald-Teal) / Defense (Nordic Cobalt) / Dual Stance (2× Reuse)** selector, 3-tier strike buttons (*Safe / Fair / Aggressive*), Crowd-Tilt Bonus bar, Poka-Yoke plain-English preview card, single solid `Arm Stance` CTA.
    - Right Zone: Live SVG No-Arbitrage Forward Curve, **Pre-News Rumor Crash-Test** (`-16%` / `-12%` wick liquidating Standard Perp in crimson while Stance stays 0% drawdown), **Your Armed Stances Multi-Vault/Multi-Ticket Portfolio**, and live Resolution + Settlement playback with real Devnet TX links.
- **Git Commits to Push (2–3 commits):**
  1. `feat(app): scaffold Stance single-screen cockpit with BigInt micro-USDC math and multi-vault switcher`
  2. `feat(app): add interactive no-arbitrage curve, Poka-Yoke preview, and pre-news rumor crash-test`
  3. `feat(app): wire Solana Devnet wallet signing, multi-ticket portfolio, and live Go API feed`

### Day 6 — Sun, Dec 6 *(End-to-End Verification, Stress Polish & Public Deployment)*
- **Build:**
  - Connect frontend live to Devnet + deploy hosted frontend URL (Vercel / Cloudflare Pages — ensuring full Interactive Demo Mode works standalone in browser even without local Go backend, plus live Devnet RPC directly from browser!).
  - Run full verification pass: Anchor Devnet tests + Go 10,000-run `go test -race` + `npm run build` + live visual browser inspection across desktop & narrow viewports.
  - *(Optional Stretch ONLY if everything above is 100% green: add 3-slot Kinetic Proofreading guard or extra Devnet `pm-AMM` volume script for `$PREDICT Spark` metrics.)*
- **Git Commits to Push (2 commits):**
  1. `test(e2e): verify full Devnet round-trip, browser UI flows, and standalone production build`
  2. `docs: add live Devnet Program ID, verified TX explorer links, and $PREDICT Spark pm-AMM integration write-up`

### Day 7 — Mon, Dec 7 *(Video Recording, README Polish & Early Draft Submission)*
- **Build:**
  - Record **2:35–2:45 crisp live demo video** (strictly `< 3:00`, jumping into the live app in the first 10 seconds — zero slides!).
  - Polish `README.md` with architecture diagram, screenshot/GIF of the `-16%` Rumor Crash-Test, verified Devnet Program ID, Explorer TX links, and exact `$PREDICT Spark` pm-AMM technical justification.
  - Submit full draft entry on `https://hackathons.solana.com` (both Main Track + `$PREDICT Spark` bounty!) **24 hours early** to avoid last-hour portal issues.
- **Git Commit to Push (1 commit):**
  1. `docs: finalize README with demo video link, Devnet proof ledger, and quickstart guide`

### Day 8 — Tue, Dec 8 *(Final Sanity Check & Lock — Deadline 21:00 UTC / Wed 01:00 AM GET)*
- **Morning / Afternoon (by 18:00 GET — 7 hours before deadline):**
  - Open the live hosted URL in an incognito browser to confirm zero errors, instant zero-wall load, working rumor crash-test, and live Devnet `pm-AMM` data.
  - Confirm GitHub repo is **Public**, demo video plays cleanly without login, and all links on `hackathons.solana.com` match.
  - **Code Freeze at 19:00 GET** (6 hours before the 01:00 AM GET deadline). No risky last-minute refactors!
