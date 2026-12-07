// Stance x EwanSpark/pmAMM — rate-limit-safe live Solana Devnet lifecycle proof.
//
// Proves all 4 on-chain lifecycles on Solana Devnet:
//   Market B (liveness drill #294): pm-AMM never resolved -> permissionless expire_market -> 100% refund
//   Market A (happy path):          pm-AMM create+pool -> Stance init -> 4 wallets arm/disarm
//                                   -> strike front-run guard -> GICOT rejection -> pm-AMM resolve(YES)
//                                   -> permissionless sync_resolution -> permissionless Pyth SOL/USD settle_market
//                                   -> claims (partial-match P&L + 100% dead-branch refund + double-claim reject)
//   Market C & D (live 3rd-party):  Stance vaults bound to live unresolved EwanSpark/pmAMM macro markets
//                                   (FOMC & US CPI) with open armed positions for the live cockpit UI.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  Connection, Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction,
  TransactionInstruction, LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const {
  TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, createMint, getOrCreateAssociatedTokenAccount,
  getAssociatedTokenAddressSync, mintTo, getAccount,
} = require("@solana/spl-token");

const RPC = process.env.RPC || "https://api.devnet.solana.com";
const STANCE = new PublicKey("7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5");
const PM_AMM = new PublicKey("EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV");
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const SOL_FEED_ID = Buffer.from("ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", "hex");
const PYTH_BTC_USD = new PublicKey("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo");
const BTC_FEED_ID = Buffer.from("e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", "hex");

// Existing Devnet dUSDC mint created in run 1 (reused so wallets keep ATAs & funds).
const EXISTING_MINT = process.env.MINT || "6kta4BgVao1FJATXB11SPYRRTvrUM8QaAKXxm2ZuFTjf";
// Existing Market B (#294) from run 1 — already past 300s grace window for immediate expire_market proof.
const EXISTING_B_MARKET_ID = 294n;
const EXISTING_B_TXS = {
  createMarket: "57SAYzNqG7szqE6tT51rw9hLV65btLxL8MRx6UFWe5bWkLtWB1fCYPhRZVNoRz5RzFYKyYUwmzv5Y49K3Xnzebrh",
  initPool: "bw4S5PzYq82SCoRkMzYnJ7Yq5xd9Wmj91sQ9FzngSemSjaHskmkfDQprQWTZ7i2jXGMAzmiQCNc5mSc9FX2dUL1",
  initStance: "3sJjooS8m9cJzqEkDDFo38ndUcEf2sF42g6Q1T5Q6dxAogMWLPKZhNzxg6UUDwKJkGWSY3gyk6MuNd1VQ2M34WTu",
  erinArm: "2UGbaS99MTaTkgjf6vETfLAcKR2EnLVEjrFYoGhL7hMWZabRp6J67vxnEMDN55Vc9FDmsrCH318vPKGmkH7p2Hie",
  expireMarket: "3Quo3QmLCefpfgmrCt9tFqkvo8Tir32WEPwz3EDt36swQA9bMdgfi45UbHPyY3eZWSuku4HBJcmYAKvVXVTFQ2KQ",
  erinClaim: "4ABuJEU3tKA3ALNGx3knrkHB7vKVMb3vfhLbirM5U9q9WWLXMvDr7tyX6GF7XFUTzsJNdpK3KpCRaBvjogt8TdE",
};

// Live third-party EwanSpark/pmAMM macro markets on Devnet.
const LIVE_THIRD_PARTY = [
  {
    label: "Market C — FOMC holds rates steady",
    pmMarket: new PublicKey("F1o6PWKLFvite4DuaCUfWY34iKmL6vJQpNu4JoxDJygS"),
    pmPool: new PublicKey("4MZbPVZCg4Lqw9MdaVrKudNmDGj5UYBcVgz5mTxir6ut"),
    pythAccount: PYTH_SOL_USD,
    feedId: SOL_FEED_ID,
    probBps: 6200,
  },
  {
    label: "Market D — US CPI YoY >= 3.1%",
    pmMarket: new PublicKey("9SfdmFVnXT6yQCqu2qMkw7Hi2LH6ozgnnMnXTHHtXjML"),
    pmPool: new PublicKey("C5PpXkWyP8bpRXdfCZcVfPa99Mm14EtkBMymUyvniwG4"),
    pythAccount: PYTH_BTC_USD,
    feedId: BTC_FEED_ID,
    probBps: 4500,
  },
];

const ROOT = path.resolve(__dirname, "..");
const KEY_DIR = path.join(__dirname, ".keys");
const OUT = path.join(ROOT, "docs", "devnet_e2e_proof.json");
const EXPLORER = (s) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;

// ---------- encoding helpers ----------
const disc = (n) => crypto.createHash("sha256").update(`global:${n}`).digest().subarray(0, 8);
const u8 = (v) => Buffer.from([v]);
const bool = (v) => Buffer.from([v ? 1 : 0]);
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
const str = (s) => { const u = Buffer.from(s, "utf8"); return Buffer.concat([u32(u.length), u]); };
const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (raw) => `$${(Number(raw) / 1e6).toFixed(6)}`;

// disableRetryOnRateLimit prevents web3.js from crashing uncaught callbacks on 429;
// our own polite backoff controls all RPC pacing.
const conn = new Connection(RPC, { commitment: "confirmed", disableRetryOnRateLimit: true });
const log = [];
function record(step, sig, extra = {}) {
  const row = { step, sig, explorer: EXPLORER(sig), ...extra };
  log.push(row);
  console.log(`✔ ${step}\n   ${row.explorer}`);
  return sig;
}

async function rpc(label, fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      await sleep(350);
      return await fn();
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      const transient = /429|Too Many|blockhash|timed out|Timeout|ECONNRESET|fetch failed|socket|503|502|504/i.test(msg);
      if (!transient || attempt >= 8) throw e;
      const waitMs = Math.min(15000, 1500 * attempt + Math.floor(Math.random() * 500));
      console.warn(`   [${label}] retry ${attempt} after ${waitMs}ms (${msg.slice(0, 70)})`);
      await sleep(waitMs);
    }
  }
}

async function send(step, ixs, signers, extra) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { blockhash, lastValidBlockHeight } = await rpc(`${step}:bh`, () => conn.getLatestBlockhash("confirmed"));
      const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
      tx.sign(...signers);
      const sig = await rpc(`${step}:send`, () => conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 2 }));
      // Polite confirmation loop (every 2.2s, max 60s) — never spams public Devnet RPC.
      for (let i = 0; i < 28; i++) {
        await sleep(2200);
        const st = await rpc(`${step}:status`, () => conn.getSignatureStatuses([sig]));
        const v = st && st.value && st.value[0];
        if (v) {
          if (v.err) throw new Error(`TX failed on-chain: ${JSON.stringify(v.err)}`);
          if (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized") {
            return record(step, sig, extra);
          }
        }
      }
      throw new Error("confirmation timed out");
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      const transient = /429|Too Many|blockhash|timed out|Timeout|ECONNRESET|fetch failed|socket|503|502|504/i.test(msg);
      if (!transient || attempt >= 5) {
        if (e.logs) console.error(e.logs.join("\n"));
        throw new Error(`${step} failed: ${msg}`);
      }
      const waitMs = 2000 * attempt;
      console.warn(`   [${step}] tx retry ${attempt} after ${waitMs}ms (${msg.slice(0, 75)})`);
      await sleep(waitMs);
    }
  }
}

async function expectFail(step, ixs, signers, needle) {
  const { blockhash, lastValidBlockHeight } = await rpc(`${step}:bh`, () => conn.getLatestBlockhash("confirmed"));
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
  tx.sign(...signers);
  const sim = await rpc(`${step}:sim`, () => conn.simulateTransaction(tx));
  if (!sim.value.err) throw new Error(`${step}: expected on-chain rejection but simulation succeeded`);
  const logs = (sim.value.logs || []).join("\n");
  const m = logs.match(/Error Code: (\w+)/);
  const matched = logs.includes(needle) || JSON.stringify(sim.value.err).includes(needle);
  log.push({ step, expectedError: needle, rejected: true, errorMatched: matched, actual: m ? m[1] : JSON.stringify(sim.value.err) });
  console.log(`✔ ${step} rejected on-chain (${m ? m[1] : needle})`);
}

async function chainNow() {
  const slot = await rpc("slot", () => conn.getSlot("confirmed"));
  const t = await rpc("blockTime", () => conn.getBlockTime(slot));
  return t || Math.floor(Date.now() / 1000);
}

// Single-shot sleep based on chain clock offset — ZERO RPC polling while waiting!
async function waitUntil(label, targetTs) {
  for (;;) {
    const now = await chainNow();
    const diff = targetTs - now;
    if (diff <= 0) return now;
    console.log(`   … sleeping ${diff + 2}s until ${label}`);
    await sleep((diff + 2) * 1000);
  }
}

const loadKeypair = (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
function walletKey(name) {
  fs.mkdirSync(KEY_DIR, { recursive: true });
  const f = path.join(KEY_DIR, `${name}.json`);
  if (fs.existsSync(f)) return loadKeypair(f);
  const kp = Keypair.generate();
  fs.writeFileSync(f, JSON.stringify(Array.from(kp.secretKey)));
  return kp;
}

// ---------- PDAs ----------
const pda = (seeds, prog) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const stanceMarketPda = (pm, auth) => pda([Buffer.from("stance_market"), pm.toBuffer(), auth.toBuffer()], STANCE);
const stanceVaultPda = (m) => pda([Buffer.from("stance_vault"), m.toBuffer()], STANCE);
const positionPda = (m, o, id) => pda([Buffer.from("stance_pos"), m.toBuffer(), o.toBuffer(), u64(id)], STANCE);

// ---------- pm-AMM instructions ----------
async function pmCreateMarketAndPool(authority, mint, authAta, resolutionTime, title, priceBps) {
  const registry = pda([Buffer.from("registry")], PM_AMM);
  const reg = await rpc("reg", () => conn.getAccountInfo(registry, "confirmed"));
  const nextId = reg.data.readBigUInt64LE(40) + 1n;
  const pmMarket = pda([Buffer.from("market"), u64(nextId)], PM_AMM);
  const yesMint = pda([Buffer.from("yes_mint"), pmMarket.toBuffer()], PM_AMM);
  const noMint = pda([Buffer.from("no_mint"), pmMarket.toBuffer()], PM_AMM);
  await send(`pm-AMM create_market #${nextId} "${title}"`, [new TransactionInstruction({
    programId: PM_AMM,
    keys: [meta(authority.publicKey, true, true), meta(registry, false, true), meta(pmMarket, false, true),
      meta(mint, false, false), meta(yesMint, false, true), meta(noMint, false, true),
      meta(SystemProgram.programId, false, false), meta(TOKEN_PROGRAM_ID, false, false),
      meta(SYSVAR_RENT_PUBKEY, false, false)],
    data: Buffer.concat([disc("create_market"), i64(resolutionTime), str(title)]),
  })], [authority], { pmMarket: pmMarket.toBase58(), marketId: nextId.toString() });

  const pmPool = pda([Buffer.from("pool"), pmMarket.toBuffer()], PM_AMM);
  const lpMint = pda([Buffer.from("lp_mint"), pmPool.toBuffer()], PM_AMM);
  const yesRes = Keypair.generate();
  const noRes = Keypair.generate();
  const collRes = (await rpc("collResAta", () => getOrCreateAssociatedTokenAccount(conn, authority, mint, pmPool, true))).address;
  const payerLp = getAssociatedTokenAddressSync(lpMint, authority.publicKey);
  await send(`pm-AMM initialize_pool #${nextId} (50 dUSDC, dynamic, P(YES)=${priceBps / 100}%)`, [new TransactionInstruction({
    programId: PM_AMM,
    keys: [meta(authority.publicKey, true, true), meta(pmMarket, false, true), meta(pmPool, false, true),
      meta(lpMint, false, true), meta(yesRes.publicKey, true, true), meta(noRes.publicKey, true, true),
      meta(collRes, false, true), meta(yesMint, false, true), meta(noMint, false, true),
      meta(mint, false, false), meta(authAta, false, true), meta(payerLp, false, true),
      meta(SystemProgram.programId, false, false), meta(TOKEN_PROGRAM_ID, false, false),
      meta(TOKEN_PROGRAM_ID, false, false), meta(ASSOCIATED_TOKEN_PROGRAM_ID, false, false),
      meta(SYSVAR_RENT_PUBKEY, false, false)],
    data: Buffer.concat([disc("initialize_pool"), u64(50_000_000n), bool(true), u16(0), u16(priceBps)]),
  })], [authority, yesRes, noRes], { pmPool: pmPool.toBase58() });
  return { pmMarket, pmPool, marketId: nextId.toString() };
}
const pmResolveIx = (authority, pmMarket, yes) => new TransactionInstruction({
  programId: PM_AMM,
  keys: [meta(authority, true, false), meta(pmMarket, false, true)],
  data: Buffer.concat([disc("resolve_market"), bool(yes)]),
});

// ---------- Stance instructions ----------
function initMarketIx(authority, pmMarket, pmPool, mint, feedId, a) {
  const market = stanceMarketPda(pmMarket, authority);
  const vault = stanceVaultPda(market);
  const ix = new TransactionInstruction({
    programId: STANCE,
    keys: [meta(authority, true, true), meta(pmMarket, false, false), meta(pmPool, false, false),
      meta(mint, false, false), meta(market, false, true), meta(vault, false, true),
      meta(TOKEN_PROGRAM_ID, false, false), meta(SystemProgram.programId, false, false),
      meta(SYSVAR_RENT_PUBKEY, false, false)],
    data: Buffer.concat([disc("initialize_market"), feedId, i64(a.gicot), i64(a.settlement),
      i64(a.grace), u64(a.spot), ...a.yes.map(u64), ...a.no.map(u64)]),
  });
  return { ix, market, vault };
}
const armIx = (owner, market, vault, ownerAta, id, p) => new TransactionInstruction({
  programId: STANCE,
  keys: [meta(owner, true, true), meta(market, false, true), meta(positionPda(market, owner, id), false, true),
    meta(ownerAta, false, true), meta(vault, false, true), meta(TOKEN_PROGRAM_ID, false, false),
    meta(SystemProgram.programId, false, false)],
  data: Buffer.concat([disc("arm_stance"), u64(id), u64(p.deposit),
    bool(p.yesArmed), bool(p.yesIsLong), u8(p.yesTier), u16(p.yesLev), u64(p.expYes),
    bool(p.noArmed), bool(p.noIsShort), u8(p.noTier), u16(p.noLev), u64(p.expNo)]),
});
const ownerIx = (name, owner, market, vault, ownerAta, id) => new TransactionInstruction({
  programId: STANCE,
  keys: [meta(owner, true, true), meta(market, false, true), meta(positionPda(market, owner, id), false, true),
    meta(ownerAta, false, true), meta(vault, false, true), meta(TOKEN_PROGRAM_ID, false, false)],
  data: Buffer.concat([disc(name), u64(id)]),
});
const syncIx = (market, pmMarket) => new TransactionInstruction({
  programId: STANCE, keys: [meta(market, false, true), meta(pmMarket, false, false)], data: disc("sync_resolution"),
});
const settleIx = (market, pythAccount) => new TransactionInstruction({
  programId: STANCE, keys: [meta(market, false, true), meta(pythAccount, false, false)], data: disc("settle_market"),
});
const expireIx = (market) => new TransactionInstruction({
  programId: STANCE, keys: [meta(market, false, true)], data: disc("expire_market"),
});

const PHASES = ["Open", "ActivatedYes", "ActivatedNo", "Settled", "ExpiredRefund"];
async function readMarket(market) {
  const info = await rpc("readMarket", () => conn.getAccountInfo(market, "confirmed"));
  if (!info) return null;
  const d = info.data;
  return {
    phase: PHASES[d[288]], winningYes: d[289] === 1,
    settlementPriceE6: d.readBigUInt64LE(290).toString(), settlementPublishTs: Number(d.readBigInt64LE(298)),
    totalDeposited: d.readBigUInt64LE(498).toString(), totalClaimed: d.readBigUInt64LE(506).toString(),
  };
}
async function readPyth(account, feedId) {
  const info = await rpc("readPyth", () => conn.getAccountInfo(account, "confirmed"));
  const d = info.data;
  if (!d.subarray(41, 73).equals(feedId)) throw new Error("Pyth feed id mismatch");
  const expo = d.readInt32LE(89);
  const raw = d.readBigInt64LE(73);
  const priceE6 = expo <= -6 ? raw / (10n ** BigInt(-6 - expo)) : raw * (10n ** BigInt(expo + 6));
  return { priceE6, publish: Number(d.readBigInt64LE(93)) };
}
function strikes(spotE6, pBps) {
  const spreads = [1000n, 1800n, 2800n];
  const p = BigInt(pBps);
  return {
    yes: spreads.map((s) => (spotE6 * (100_000_000n + s * (10_000n - p))) / 100_000_000n),
    no: spreads.map((s) => (spotE6 * (100_000_000n - s * p)) / 100_000_000n),
  };
}

async function main() {
  const authPath = process.env.AUTHORITY_KEYPAIR;
  if (!authPath) throw new Error("Set AUTHORITY_KEYPAIR to deployer id.json");
  const authority = loadKeypair(authPath);
  const W = Object.fromEntries(["alice", "bob", "carol", "dave", "erin"].map((n) => [n, walletKey(n)]));
  const authBal = await rpc("authBal", () => conn.getBalance(authority.publicKey));
  console.log(`Authority ${authority.publicKey.toBase58()}  balance ${(authBal / LAMPORTS_PER_SOL).toFixed(4)} SOL`);

  // Ensure wallets have >= 0.015 SOL.
  const fund = [];
  for (const kp of Object.values(W)) {
    const b = await rpc("bal", () => conn.getBalance(kp.publicKey));
    if (b < 0.015 * LAMPORTS_PER_SOL) {
      fund.push(SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: kp.publicKey, lamports: 0.025 * LAMPORTS_PER_SOL }));
    }
  }
  if (fund.length) await send(`fund ${fund.length} wallets`, fund, [authority]);

  // Reuse existing dUSDC mint (or create if missing).
  let mint = new PublicKey(EXISTING_MINT);
  const mintInfo = await rpc("mintInfo", () => conn.getAccountInfo(mint));
  if (!mintInfo) mint = await createMint(conn, authority, authority.publicKey, null, 6);
  console.log(`dUSDC mint ${mint.toBase58()}`);

  const ata = { authority: (await rpc("ata:auth", () => getOrCreateAssociatedTokenAccount(conn, authority, mint, authority.publicKey))).address };
  for (const [n, kp] of Object.entries(W)) {
    ata[n] = (await rpc(`ata:${n}`, () => getOrCreateAssociatedTokenAccount(conn, authority, mint, kp.publicKey))).address;
    const bal = (await rpc(`tbal:${n}`, () => getAccount(conn, ata[n]))).amount;
    if (bal < 500_000_000n) {
      await rpc(`mint:${n}`, () => mintTo(conn, authority, mint, ata[n], authority, 1_000_000_000n));
    }
  }
  const authTokBal = (await rpc("tbal:auth", () => getAccount(conn, ata.authority))).amount;
  if (authTokBal < 200_000_000n) {
    await rpc("mint:auth", () => mintTo(conn, authority, mint, ata.authority, authority, 500_000_000n));
  }

  // ===== 1. MARKET B (liveness drill #294 — already past 300s grace window!) =====
  console.log("\n--- 1. Market B: Emergency Expiry Refund Drill (pm-AMM #294) ---");
  const pmMarketB = pda([Buffer.from("market"), u64(EXISTING_B_MARKET_ID)], PM_AMM);
  const stanceB = stanceMarketPda(pmMarketB, authority.publicKey);
  const vaultB = stanceVaultPda(stanceB);
  const stateB0 = await readMarket(stanceB);
  let erinRefund = 50_000_000n;
  if (stateB0 && stateB0.phase !== "ExpiredRefund") {
    await send("expire_market B — permissionless liveness escape hatch (by dave)", [expireIx(stanceB)], [W.dave],
      { stanceMarket: stanceB.toBase58(), pmMarket: pmMarketB.toBase58() });
  }
  const erinPosB = await rpc("erinPosB", () => conn.getAccountInfo(positionPda(stanceB, W.erin.publicKey, 1)));
  if (erinPosB) {
    const before = (await rpc("erinBal0", () => getAccount(conn, ata.erin))).amount;
    await send("erin claim_payout B — 100% principal refund + rent closed",
      [ownerIx("claim_payout", W.erin.publicKey, stanceB, vaultB, ata.erin, 1)], [W.erin]);
    const after = (await rpc("erinBal1", () => getAccount(conn, ata.erin))).amount;
    erinRefund = after - before;
    console.log(`   erin refunded: ${usd(erinRefund)} (expected $50.000000)`);
  }
  const finalB = await readMarket(stanceB);

  // ===== 2. MARKET A (full happy path + live Pyth SOL/USD settlement) =====
  console.log("\n--- 2. Market A: Full Happy-Path Lifecycle + Live Pyth Settlement ---");
  const t0 = await chainNow();
  const resA = t0 + 135;
  const A = await pmCreateMarketAndPool(authority, mint, ata.authority, resA, "SOL ETF weekly inflows > $250M? (Stance Live Proof)", 6000);
  const pyth0 = await readPyth(PYTH_SOL_USD, SOL_FEED_ID);
  const kA = strikes(pyth0.priceE6, 6000);
  const now1 = await chainNow();
  const gicotA = now1 + 65;
  const settleA = resA + 15;
  if (gicotA >= resA - 10) throw new Error(`Setup window tight: gicot ${gicotA} vs res ${resA}`);
  const mA = initMarketIx(authority.publicKey, A.pmMarket, A.pmPool, mint, SOL_FEED_ID,
    { gicot: gicotA, settlement: settleA, grace: 900, spot: pyth0.priceE6, yes: kA.yes, no: kA.no });
  await send("Stance initialize_market A (Pyth SOL/USD feed, 3-tier strikes)", [mA.ix], [authority],
    { stanceMarket: mA.market.toBase58(), vault: mA.vault.toBase58(), spotE6: pyth0.priceE6.toString(),
      yesStrikesE6: kA.yes.map(String), noStrikesE6: kA.no.map(String), gicotTs: gicotA, resolutionTs: resA, settlementTs: settleA });

  const T1 = 1;
  const P = {
    alice: { deposit: 300_000_000n, yesArmed: true, yesIsLong: true, yesTier: T1, yesLev: 50_000, expYes: kA.yes[T1],
      noArmed: true, noIsShort: true, noTier: T1, noLev: 50_000, expNo: kA.no[T1] },
    bob: { deposit: 200_000_000n, yesArmed: true, yesIsLong: false, yesTier: T1, yesLev: 50_000, expYes: kA.yes[T1],
      noArmed: false, noIsShort: false, noTier: 0, noLev: 0, expNo: 0n },
    carol: { deposit: 150_000_000n, yesArmed: false, yesIsLong: false, yesTier: 0, yesLev: 0, expYes: 0n,
      noArmed: true, noIsShort: false, noTier: T1, noLev: 50_000, expNo: kA.no[T1] },
    dave: { deposit: 100_000_000n, yesArmed: true, yesIsLong: true, yesTier: 0, yesLev: 30_000, expYes: kA.yes[0],
      noArmed: false, noIsShort: false, noTier: 0, noLev: 0, expNo: 0n },
  };
  await expectFail("arm_stance stale strike guard (front-run defense)",
    [armIx(W.dave.publicKey, mA.market, mA.vault, ata.dave, 99, { ...P.dave, expYes: kA.yes[0] + 1n })],
    [W.dave], "StrikeSlippageMismatch");
  await send("alice arm_stance — Dual Stance $300 (YES long + NO short, Fair tier, 5x)",
    [armIx(W.alice.publicKey, mA.market, mA.vault, ata.alice, 1, P.alice)], [W.alice]);
  await send("bob arm_stance — $200 YES short (Fair tier, 5x)",
    [armIx(W.bob.publicKey, mA.market, mA.vault, ata.bob, 1, P.bob)], [W.bob]);
  await send("carol arm_stance — $150 NO long (Fair tier, 5x — dead branch)",
    [armIx(W.carol.publicKey, mA.market, mA.vault, ata.carol, 1, P.carol)], [W.carol]);
  await send("dave arm_stance — $100 YES long (Safe tier, 3x)",
    [armIx(W.dave.publicKey, mA.market, mA.vault, ata.dave, 1, P.dave)], [W.dave]);
  await send("dave disarm_stance — pre-GICOT exit (100% refund + rent closed)",
    [ownerIx("disarm_stance", W.dave.publicKey, mA.market, mA.vault, ata.dave, 1)], [W.dave]);

  await waitUntil("GICOT A", gicotA + 2);
  await expectFail("arm_stance after GICOT cutoff",
    [armIx(W.dave.publicKey, mA.market, mA.vault, ata.dave, 2, P.dave)], [W.dave], "GicotPassed");

  await waitUntil("pm-AMM resolution_time A", resA + 2);
  await send("pm-AMM resolve_market A -> YES", [pmResolveIx(authority.publicKey, A.pmMarket, true)], [authority]);
  await send("sync_resolution A — permissionless crank (by carol)", [syncIx(mA.market, A.pmMarket)], [W.carol]);

  await waitUntil("settlement_ts A", settleA + 2);
  for (let i = 0; i < 20; i++) {
    const p = await readPyth(PYTH_SOL_USD, SOL_FEED_ID);
    const now = await chainNow();
    if (p.publish >= settleA && now - p.publish <= 100) {
      console.log(`   Pyth SOL/USD fresh: ${usd(p.priceE6)} publish=${p.publish} (age ${now - p.publish}s)`);
      break;
    }
    console.log(`   … waiting for fresh Pyth SOL/USD publish >= ${settleA} (current ${p.publish})`);
    await sleep(5000);
  }
  await send("settle_market A — permissionless Pyth PriceUpdateV2 SOL/USD (by bob)",
    [settleIx(mA.market, PYTH_SOL_USD)], [W.bob]);
  const settledA = await readMarket(mA.market);
  console.log(`   settled @ ${usd(settledA.settlementPriceE6)} (publish ${settledA.settlementPublishTs})`);

  const payouts = {};
  for (const n of ["alice", "bob", "carol"]) {
    const before = (await rpc(`bal0:${n}`, () => getAccount(conn, ata[n]))).amount;
    await send(`${n} claim_payout A (conserved payout + rent closed)`,
      [ownerIx("claim_payout", W[n].publicKey, mA.market, mA.vault, ata[n], 1)], [W[n]]);
    const after = (await rpc(`bal1:${n}`, () => getAccount(conn, ata[n]))).amount;
    const got = after - before;
    payouts[n] = { deposit: P[n].deposit.toString(), payout: got.toString(), pnl: usd(got - P[n].deposit) };
    console.log(`   ${n}: deposit ${usd(P[n].deposit)} -> payout ${usd(got)} (PnL ${payouts[n].pnl})`);
  }
  await expectFail("double claim_payout (alice)",
    [ownerIx("claim_payout", W.alice.publicKey, mA.market, mA.vault, ata.alice, 1)], [W.alice], "AccountNotInitialized");
  const finalA = await readMarket(mA.market);
  const vaultLeftA = (await rpc("vaultA", () => getAccount(conn, mA.vault))).amount;

  // ===== 3. LIVE THIRD-PARTY EwanSpark/pmAMM MACRO MARKETS (left open for UI) =====
  console.log("\n--- 3. Live Third-Party pm-AMM Macro Vaults (FOMC & US CPI) ---");
  const liveVaults = [];
  for (let idx = 0; idx < LIVE_THIRD_PARTY.length; idx++) {
    const cfg = LIVE_THIRD_PARTY[idx];
    const info = await rpc(`pm:${idx}`, () => conn.getAccountInfo(cfg.pmMarket, "confirmed"));
    if (!info) continue;
    const resTs = Number(info.data.readBigInt64LE(136));
    const pyth = await readPyth(cfg.pythAccount, cfg.feedId);
    const k = strikes(pyth.priceE6, cfg.probBps);
    const mv = initMarketIx(authority.publicKey, cfg.pmMarket, cfg.pmPool, mint, cfg.feedId,
      { gicot: resTs - 3600, settlement: resTs + 600, grace: 7 * 86_400, spot: pyth.priceE6, yes: k.yes, no: k.no });
    const exists = await rpc(`mv:${idx}`, () => conn.getAccountInfo(mv.market));
    if (!exists) {
      await send(`Stance initialize_market (${cfg.label})`, [mv.ix], [authority],
        { stanceMarket: mv.market.toBase58(), vault: mv.vault.toBase58(), pmMarket: cfg.pmMarket.toBase58() });
    }
    // Arm 2 open tickets on Market C (FOMC), 1 open ticket on Market D (CPI) if not yet armed.
    if (idx === 0) {
      if (!(await rpc("c:alice", () => conn.getAccountInfo(positionPda(mv.market, W.alice.publicKey, 10))))) {
        await send("alice arm_stance on FOMC vault — $120 Dual Stance (live open)",
          [armIx(W.alice.publicKey, mv.market, mv.vault, ata.alice, 10,
            { deposit: 120_000_000n, yesArmed: true, yesIsLong: true, yesTier: 1, yesLev: 50_000, expYes: k.yes[1],
              noArmed: true, noIsShort: true, noTier: 1, noLev: 50_000, expNo: k.no[1] })], [W.alice]);
      }
      if (!(await rpc("c:bob", () => conn.getAccountInfo(positionPda(mv.market, W.bob.publicKey, 10))))) {
        await send("bob arm_stance on FOMC vault — $80 YES short (live open)",
          [armIx(W.bob.publicKey, mv.market, mv.vault, ata.bob, 10,
            { deposit: 80_000_000n, yesArmed: true, yesIsLong: false, yesTier: 1, yesLev: 50_000, expYes: k.yes[1],
              noArmed: false, noIsShort: false, noTier: 0, noLev: 0, expNo: 0n })], [W.bob]);
      }
    } else if (!(await rpc("d:carol", () => conn.getAccountInfo(positionPda(mv.market, W.carol.publicKey, 10))))) {
      await send("carol arm_stance on CPI vault — $100 NO long (live open)",
        [armIx(W.carol.publicKey, mv.market, mv.vault, ata.carol, 10,
          { deposit: 100_000_000n, yesArmed: false, yesIsLong: false, yesTier: 0, yesLev: 0, expYes: 0n,
            noArmed: true, noIsShort: false, noTier: 1, noLev: 50_000, expNo: k.no[1] })], [W.carol]);
    }
    liveVaults.push({
      label: cfg.label, pmMarket: cfg.pmMarket.toBase58(), pmPool: cfg.pmPool.toBase58(),
      stanceMarket: mv.market.toBase58(), vault: mv.vault.toBase58(),
      spotE6: pyth.priceE6.toString(), yesStrikesE6: k.yes.map(String), noStrikesE6: k.no.map(String),
      state: await readMarket(mv.market),
    });
  }

  const summary = {
    generatedAt: new Date().toISOString(), rpc: RPC,
    stanceProgram: STANCE.toBase58(), pmAmmProgram: PM_AMM.toBase58(),
    pythSolUsd: PYTH_SOL_USD.toBase58(), pythBtcUsd: PYTH_BTC_USD.toBase58(),
    collateralMint: mint.toBase58(),
    wallets: Object.fromEntries(Object.entries(W).map(([n, k]) => [n, k.publicKey.toBase58()])),
    marketA: {
      pmMarketId: A.marketId, pmMarket: A.pmMarket.toBase58(), pmPool: A.pmPool.toBase58(),
      stanceMarket: mA.market.toBase58(), vault: mA.vault.toBase58(),
      spotAnchorE6: pyth0.priceE6.toString(), yesStrikesE6: kA.yes.map(String), noStrikesE6: kA.no.map(String),
      final: finalA, vaultRemaining: vaultLeftA.toString(), payouts,
    },
    marketB: {
      pmMarketId: EXISTING_B_MARKET_ID.toString(), pmMarket: pmMarketB.toBase58(),
      stanceMarket: stanceB.toBase58(), vault: vaultB.toBase58(),
      setupTxs: EXISTING_B_TXS, final: finalB, erinRefund: erinRefund.toString(),
    },
    liveThirdPartyVaults: liveVaults,
    steps: log,
  };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  const totalIn = Object.values(payouts).reduce((s, p) => s + BigInt(p.deposit), 0n);
  const totalOut = Object.values(payouts).reduce((s, p) => s + BigInt(p.payout), 0n);
  console.log(`\n=== DEVNET PROOF COMPLETE ===`);
  console.log(`Conservation A: deposited ${usd(totalIn)} -> claimed ${usd(totalOut)} (vault dust ${usd(vaultLeftA)})`);
  console.log(`Liveness B:     erin refunded ${usd(erinRefund)} of $50.000000`);
  console.log(`Live Vaults:    ${liveVaults.map((v) => `${v.label} -> ${v.stanceMarket}`).join(" | ")}`);
  console.log(`Proof JSON:     ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  try { fs.writeFileSync(OUT.replace(".json", ".partial.json"), JSON.stringify({ error: String(e), steps: log }, null, 2)); } catch (_) {}
  process.exit(1);
});
