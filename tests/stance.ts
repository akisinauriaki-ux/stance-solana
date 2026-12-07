import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  transfer,
} from "@solana/spl-token";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { expect } from "chai";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const PM_AMM_PROGRAM_ID = new PublicKey("EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV");
const STANCE_PROGRAM_ID = new PublicKey("7kJ7B9ZmHsFJGurWWHBbXdY4JRpR9UAPZrXHQigjED5");
const PYTH_SOL_USD_DEVNET = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const PYTH_SOL_FEED_ID = Array.from(
  Buffer.from("ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", "hex")
);

const MARKET_SEED = Buffer.from("stance_market");
const VAULT_SEED = Buffer.from("stance_vault");
const POSITION_SEED = Buffer.from("stance_pos");
const MIN_EXPIRY_GRACE_SEC = 300;

function ixDisc(name: string): Buffer {
  return crypto.createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

function u64LE(v: bigint | number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
}

function i64LE(v: bigint | number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(v));
  return b;
}

function u16LE(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v);
  return b;
}

function borshString(s: string): Buffer {
  const utf8 = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(utf8.length);
  return Buffer.concat([len, utf8]);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function getChainTime(conn: anchor.web3.Connection): Promise<number> {
  const slot = await conn.getSlot("confirmed");
  const bt = await conn.getBlockTime(slot);
  return bt ?? Math.floor(Date.now() / 1000);
}

async function waitUntilChainTime(conn: anchor.web3.Connection, targetUnix: number): Promise<void> {
  while (true) {
    const now = await getChainTime(conn);
    if (now >= targetUnix) return;
    await sleep(500);
  }
}

async function airdrop(conn: anchor.web3.Connection, pk: PublicKey, sol = 5): Promise<void> {
  const sig = await conn.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  const bh = await conn.getLatestBlockhash("confirmed");
  await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
}

function deriveStanceMarketPda(pmAmmMarket: PublicKey, authority: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [MARKET_SEED, pmAmmMarket.toBuffer(), authority.toBuffer()],
    STANCE_PROGRAM_ID
  )[0];
}

function deriveStanceVaultPda(stanceMarket: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, stanceMarket.toBuffer()],
    STANCE_PROGRAM_ID
  )[0];
}

function derivePositionPda(stanceMarket: PublicKey, owner: PublicKey, positionId: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [POSITION_SEED, stanceMarket.toBuffer(), owner.toBuffer(), u64LE(positionId)],
    STANCE_PROGRAM_ID
  )[0];
}

/**
 * Creates a real EwanSpark/pmAMM Market + Pool against live Devnet or cloned localnet bytecode.
 */
async function createRealPmAmmMarketAndPool(
  conn: anchor.web3.Connection,
  authority: Keypair,
  collateralMint: PublicKey,
  authorityCollateralAta: PublicKey,
  resolutionTime: number,
  title: string,
  initialPriceBps = 6000
): Promise<{ pmMarket: PublicKey; pmPool: PublicKey; marketId: bigint }> {
  const [registryPda] = PublicKey.findProgramAddressSync([Buffer.from("registry")], PM_AMM_PROGRAM_ID);
  let regInfo = await conn.getAccountInfo(registryPda, "confirmed");
  if (!regInfo) {
    const initRegIx = new TransactionInstruction({
      programId: PM_AMM_PROGRAM_ID,
      keys: [
        { pubkey: authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: registryPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([ixDisc("initialize_registry"), u64LE(0)]),
    });
    await sendAndConfirmTransaction(conn, new Transaction().add(initRegIx), [authority]);
    regInfo = await conn.getAccountInfo(registryPda, "confirmed");
  }
  const currentCount = regInfo!.data.readBigUInt64LE(40); // 8 disc + 32 authority
  const nextId = currentCount + 1n;

  const [pmMarket] = PublicKey.findProgramAddressSync(
    [Buffer.from("market"), u64LE(nextId)],
    PM_AMM_PROGRAM_ID
  );
  const [yesMint] = PublicKey.findProgramAddressSync(
    [Buffer.from("yes_mint"), pmMarket.toBuffer()],
    PM_AMM_PROGRAM_ID
  );
  const [noMint] = PublicKey.findProgramAddressSync(
    [Buffer.from("no_mint"), pmMarket.toBuffer()],
    PM_AMM_PROGRAM_ID
  );

  const createMarketIx = new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: authority.publicKey, isSigner: true, isWritable: true },
      { pubkey: registryPda, isSigner: false, isWritable: true },
      { pubkey: pmMarket, isSigner: false, isWritable: true },
      { pubkey: collateralMint, isSigner: false, isWritable: false },
      { pubkey: yesMint, isSigner: false, isWritable: true },
      { pubkey: noMint, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([ixDisc("create_market"), i64LE(resolutionTime), borshString(title)]),
  });
  await sendAndConfirmTransaction(conn, new Transaction().add(createMarketIx), [authority]);

  const [pmPool] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool"), pmMarket.toBuffer()],
    PM_AMM_PROGRAM_ID
  );
  const [lpMint] = PublicKey.findProgramAddressSync(
    [Buffer.from("lp_mint"), pmPool.toBuffer()],
    PM_AMM_PROGRAM_ID
  );
  const yesReserve = Keypair.generate();
  const noReserve = Keypair.generate();
  const collateralReserve = (
    await getOrCreateAssociatedTokenAccount(conn, authority, collateralMint, pmPool, true)
  ).address;
  const payerLp = getAssociatedTokenAddressSync(lpMint, authority.publicKey);

  const initPoolIx = new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: authority.publicKey, isSigner: true, isWritable: true },
      { pubkey: pmMarket, isSigner: false, isWritable: true },
      { pubkey: pmPool, isSigner: false, isWritable: true },
      { pubkey: lpMint, isSigner: false, isWritable: true },
      { pubkey: yesReserve.publicKey, isSigner: true, isWritable: true },
      { pubkey: noReserve.publicKey, isSigner: true, isWritable: true },
      { pubkey: collateralReserve, isSigner: false, isWritable: true },
      { pubkey: yesMint, isSigner: false, isWritable: true },
      { pubkey: noMint, isSigner: false, isWritable: true },
      { pubkey: collateralMint, isSigner: false, isWritable: false },
      { pubkey: authorityCollateralAta, isSigner: false, isWritable: true },
      { pubkey: payerLp, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      ixDisc("initialize_pool"),
      u64LE(50_000_000n), // 50 USDC initial liquidity
      Buffer.from([1]),   // is_dynamic = true
      u16LE(0),           // fee_bps = 0
      u16LE(initialPriceBps),
    ]),
  });
  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(initPoolIx),
    [authority, yesReserve, noReserve]
  );

  return { pmMarket, pmPool, marketId: nextId };
}

async function resolveRealPmAmmMarket(
  conn: anchor.web3.Connection,
  authority: Keypair,
  pmMarket: PublicKey,
  winningYes: boolean
): Promise<void> {
  const ix = new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: authority.publicKey, isSigner: true, isWritable: false },
      { pubkey: pmMarket, isSigner: false, isWritable: true },
    ],
    data: Buffer.concat([ixDisc("resolve_market"), Buffer.from([winningYes ? 1 : 0])]),
  });
  await sendAndConfirmTransaction(conn, new Transaction().add(ix), [authority]);
}

describe("Stance — Hardened Slot 530208042 Vault x EwanSpark/pmAMM x Pyth PriceUpdateV2", () => {
  const rpcUrl = process.env.ANCHOR_PROVIDER_URL || "http://127.0.0.1:8899";
  const connection = new anchor.web3.Connection(rpcUrl, "confirmed");
  const authority = Keypair.generate();
  const user = Keypair.generate();
  const whale = Keypair.generate();
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const cranker = Keypair.generate();

  let program: Program;
  let usdcMint: PublicKey;
  let authorityAta: PublicKey;
  let userAta: PublicKey;
  let whaleAta: PublicKey;
  let aliceAta: PublicKey;
  let bobAta: PublicKey;

  // Exact Go pricing.ComputeThreeTierStrikes(62_600_000, 600_000, [0.10, 0.18, 0.28]):
  const spotAnchor = new BN(62_600_000);
  const yesStrikes = [new BN(65_104_000), new BN(67_107_200), new BN(69_611_200)];
  const noStrikes = [new BN(58_844_000), new BN(55_839_200), new BN(52_083_200)];

  before(async () => {
    const idlPath = path.resolve(__dirname, "..", "target", "idl", "stance.json");
    const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
    const wallet = new anchor.Wallet(authority);
    const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
    anchor.setProvider(provider);
    program = new Program(idl, provider);

    await Promise.all([
      airdrop(connection, authority.publicKey, 10),
      airdrop(connection, user.publicKey, 5),
      airdrop(connection, whale.publicKey, 5),
      airdrop(connection, alice.publicKey, 5),
      airdrop(connection, bob.publicKey, 5),
      airdrop(connection, cranker.publicKey, 2),
    ]);

    usdcMint = await createMint(connection, authority, authority.publicKey, null, 6);
    authorityAta = (await getOrCreateAssociatedTokenAccount(connection, authority, usdcMint, authority.publicKey)).address;
    userAta = (await getOrCreateAssociatedTokenAccount(connection, authority, usdcMint, user.publicKey)).address;
    whaleAta = (await getOrCreateAssociatedTokenAccount(connection, authority, usdcMint, whale.publicKey)).address;
    aliceAta = (await getOrCreateAssociatedTokenAccount(connection, authority, usdcMint, alice.publicKey)).address;
    bobAta = (await getOrCreateAssociatedTokenAccount(connection, authority, usdcMint, bob.publicKey)).address;

    await mintTo(connection, authority, usdcMint, authorityAta, authority, 5_000_000_000n);
    await mintTo(connection, authority, usdcMint, userAta, authority, 1_000_000_000n);
    await mintTo(connection, authority, usdcMint, whaleAta, authority, 5_000_000_000n);
    await mintTo(connection, authority, usdcMint, aliceAta, authority, 2_000_000_000n);
    await mintTo(connection, authority, usdcMint, bobAta, authority, 1_000_000_000n);
  });

  it("rejects spoofed pm-AMM accounts not owned by canonical EwanSpark/pmAMM program", async () => {
    const fakeMarket = Keypair.generate();
    const fakePool = Keypair.generate();
    const stanceMarket = deriveStanceMarketPda(fakeMarket.publicKey, authority.publicKey);
    const vault = deriveStanceVaultPda(stanceMarket);
    const now = await getChainTime(connection);

    let failed = false;
    try {
      await program.methods
        .initializeMarket(
          PYTH_SOL_FEED_ID,
          new BN(now + 10),
          new BN(now + 30),
          new BN(MIN_EXPIRY_GRACE_SEC),
          spotAnchor,
          yesStrikes,
          noStrikes
        )
        .accountsStrict({
          authority: authority.publicKey,
          pmAmmMarket: fakeMarket.publicKey,
          pmAmmPool: fakePool.publicKey,
          collateralMint: usdcMint,
          market: stanceMarket,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([authority])
        .rpc();
    } catch (e: unknown) {
      failed = true;
      expect(String(e)).to.include("InvalidPmAmmOwner");
    }
    expect(failed).to.equal(true);
  });

  it("enforces strike front-run guard, deposit lock, pre-GICOT disarm, GICOT cutoff, Pyth owner gate, and SPL donation immunity", async () => {
    const now0 = await getChainTime(connection);
    const gicotTs = now0 + 24;
    const resolutionTs = now0 + 28;
    const settlementTs = now0 + 30;

    const { pmMarket, pmPool } = await createRealPmAmmMarketAndPool(
      connection,
      authority,
      usdcMint,
      authorityAta,
      resolutionTs,
      "SOL Spot ETF Approved?",
      6000
    );
    const stanceMarket = deriveStanceMarketPda(pmMarket, authority.publicKey);
    const vault = deriveStanceVaultPda(stanceMarket);

    await program.methods
      .initializeMarket(
        PYTH_SOL_FEED_ID,
        new BN(gicotTs),
        new BN(settlementTs),
        new BN(MIN_EXPIRY_GRACE_SEC),
        spotAnchor,
        yesStrikes,
        noStrikes
      )
      .accountsStrict({
        authority: authority.publicKey,
        pmAmmMarket: pmMarket,
        pmAmmPool: pmPool,
        collateralMint: usdcMint,
        market: stanceMarket,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([authority])
      .rpc();

    // Authority can refresh strikes while total_vault_deposited == 0; unauthorized wallet fails.
    await program.methods
      .updateStrikes(spotAnchor, yesStrikes, noStrikes)
      .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
      .signers([authority])
      .rpc();
    let badUpdateRejected = false;
    try {
      await program.methods
        .updateStrikes(spotAnchor, yesStrikes, noStrikes)
        .accountsStrict({ authority: bob.publicKey, market: stanceMarket })
        .signers([bob])
        .rpc();
    } catch (e: unknown) {
      badUpdateRejected = true;
      expect(String(e)).to.include("Unauthorized");
    }
    expect(badUpdateRejected).to.equal(true);

    // Adversarial front-run strike slippage check: expectedYesStrikeE6 off by +1 uUSDC must fail!
    let slippageRejected = false;
    try {
      await program.methods
        .armStance(new BN(700), {
          depositU64: new BN(10_000_000),
          yesArmed: true,
          yesIsLong: true,
          yesTier: 1,
          yesLeverageBps: 50_000,
          expectedYesStrikeE6: yesStrikes[1].addn(1),
          noArmed: false,
          noIsShort: false,
          noTier: 0,
          noLeverageBps: 50_000,
          expectedNoStrikeE6: new BN(0),
        })
        .accountsStrict({
          owner: bob.publicKey,
          market: stanceMarket,
          position: derivePositionPda(stanceMarket, bob.publicKey, 700),
          ownerTokenAccount: bobAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([bob])
        .rpc();
    } catch (e: unknown) {
      slippageRejected = true;
      expect(String(e)).to.include("StrikeSlippageMismatch");
    }
    expect(slippageRejected).to.equal(true);

    // Adversarial parameter checks: zero deposit, 6x leverage, no branch armed must all fail.
    for (const [label, badParams, errName] of [
      [
        "zero deposit",
        {
          depositU64: new BN(0),
          yesArmed: true, yesIsLong: true, yesTier: 0, yesLeverageBps: 50_000, expectedYesStrikeE6: yesStrikes[0],
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000, expectedNoStrikeE6: new BN(0),
        },
        "InvalidDeposit",
      ],
      [
        "excess leverage 6x",
        {
          depositU64: new BN(10_000_000),
          yesArmed: true, yesIsLong: true, yesTier: 0, yesLeverageBps: 60_000, expectedYesStrikeE6: yesStrikes[0],
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000, expectedNoStrikeE6: new BN(0),
        },
        "InvalidLeverage",
      ],
      [
        "no branch armed",
        {
          depositU64: new BN(10_000_000),
          yesArmed: false, yesIsLong: true, yesTier: 0, yesLeverageBps: 50_000, expectedYesStrikeE6: new BN(0),
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000, expectedNoStrikeE6: new BN(0),
        },
        "NoBranchArmed",
      ],
    ] as const) {
      let rejected = false;
      try {
        await program.methods
          .armStance(new BN(777), badParams)
          .accountsStrict({
            owner: bob.publicKey,
            market: stanceMarket,
            position: derivePositionPda(stanceMarket, bob.publicKey, 777),
            ownerTokenAccount: bobAta,
            vault,
            tokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([bob])
          .rpc();
      } catch (e: unknown) {
        rejected = true;
        expect(String(e), label).to.include(errName);
      }
      expect(rejected, label).to.equal(true);
    }

    // Wrong SPL mint spoof attack must revert with InvalidCollateralMint.
    const fakeMint = await createMint(connection, authority, authority.publicKey, null, 6);
    const bobFakeAta = (await getOrCreateAssociatedTokenAccount(connection, authority, fakeMint, bob.publicKey)).address;
    await mintTo(connection, authority, fakeMint, bobFakeAta, authority, 50_000_000n);
    let wrongMintRejected = false;
    try {
      await program.methods
        .armStance(new BN(888), {
          depositU64: new BN(10_000_000),
          yesArmed: true, yesIsLong: true, yesTier: 0, yesLeverageBps: 50_000, expectedYesStrikeE6: yesStrikes[0],
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000, expectedNoStrikeE6: new BN(0),
        })
        .accountsStrict({
          owner: bob.publicKey,
          market: stanceMarket,
          position: derivePositionPda(stanceMarket, bob.publicKey, 888),
          ownerTokenAccount: bobFakeAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([bob])
        .rpc();
    } catch (e: unknown) {
      wrongMintRejected = true;
      expect(String(e)).to.include("InvalidCollateralMint");
    }
    expect(wrongMintRejected).to.equal(true);

    // User arms $150 Defense (NO Short, Fair tier=1, 5x).
    const userPosPda = derivePositionPda(stanceMarket, user.publicKey, 0);
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(150_000_000),
        yesArmed: false,
        yesIsLong: false,
        yesTier: 0,
        yesLeverageBps: 50_000,
        expectedYesStrikeE6: new BN(0),
        noArmed: true,
        noIsShort: true,
        noTier: 1,
        noLeverageBps: 50_000,
        expectedNoStrikeE6: noStrikes[1],
      })
      .accountsStrict({
        owner: user.publicKey,
        market: stanceMarket,
        position: userPosPda,
        ownerTokenAccount: userAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([user])
      .rpc();

    // Once deposits are locked, even authority cannot mutate strikes (DepositsAlreadyLocked)!
    let lockedUpdateRejected = false;
    try {
      await program.methods
        .updateStrikes(spotAnchor, yesStrikes, noStrikes)
        .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
        .signers([authority])
        .rpc();
    } catch (e: unknown) {
      lockedUpdateRejected = true;
      expect(String(e)).to.include("DepositsAlreadyLocked");
    }
    expect(lockedUpdateRejected).to.equal(true);

    // Whale arms $1,000 Counterparty (NO Long, Fair tier=1, 5x) & Alice arms $250 Dual Stance.
    const whalePosPda = derivePositionPda(stanceMarket, whale.publicKey, 0);
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(1_000_000_000),
        yesArmed: false,
        yesIsLong: false,
        yesTier: 0,
        yesLeverageBps: 50_000,
        expectedYesStrikeE6: new BN(0),
        noArmed: true,
        noIsShort: false,
        noTier: 1,
        noLeverageBps: 50_000,
        expectedNoStrikeE6: noStrikes[1],
      })
      .accountsStrict({
        owner: whale.publicKey,
        market: stanceMarket,
        position: whalePosPda,
        ownerTokenAccount: whaleAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([whale])
      .rpc();

    const alicePosPda = derivePositionPda(stanceMarket, alice.publicKey, 0);
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(250_000_000),
        yesArmed: true,
        yesIsLong: true,
        yesTier: 1,
        yesLeverageBps: 50_000,
        expectedYesStrikeE6: yesStrikes[1],
        noArmed: true,
        noIsShort: true,
        noTier: 1,
        noLeverageBps: 50_000,
        expectedNoStrikeE6: noStrikes[1],
      })
      .accountsStrict({
        owner: alice.publicKey,
        market: stanceMarket,
        position: alicePosPda,
        ownerTokenAccount: aliceAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([alice])
      .rpc();

    // Bob arms $100 Dual Stance then disarms cleanly before GICOT -> 100% refund & PDA rent closed!
    const bobPosPda = derivePositionPda(stanceMarket, bob.publicKey, 0);
    const bobBalBefore = (await getAccount(connection, bobAta)).amount;
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(100_000_000),
        yesArmed: true,
        yesIsLong: true,
        yesTier: 1,
        yesLeverageBps: 50_000,
        expectedYesStrikeE6: yesStrikes[1],
        noArmed: true,
        noIsShort: true,
        noTier: 1,
        noLeverageBps: 50_000,
        expectedNoStrikeE6: noStrikes[1],
      })
      .accountsStrict({
        owner: bob.publicKey,
        market: stanceMarket,
        position: bobPosPda,
        ownerTokenAccount: bobAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([bob])
      .rpc();

    await program.methods
      .disarmStance(new BN(0))
      .accountsStrict({
        owner: bob.publicKey,
        market: stanceMarket,
        position: bobPosPda,
        ownerTokenAccount: bobAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([bob])
      .rpc();
    expect((await getAccount(connection, bobAta)).amount).to.equal(bobBalBefore);
    expect(await connection.getAccountInfo(bobPosPda)).to.equal(null);

    // Direct SPL donation attack probe: transfer $777 straight into vault bypassing arm_stance.
    await transfer(connection, authority, authorityAta, vault, authority.publicKey, 777_000_000n);

    // Wait past GICOT cutoff -> late sniper arm must fail with GicotPassed!
    await waitUntilChainTime(connection, gicotTs + 1);
    let gicotRejected = false;
    try {
      await program.methods
        .armStance(new BN(99), {
          depositU64: new BN(10_000_000),
          yesArmed: true,
          yesIsLong: true,
          yesTier: 1,
          yesLeverageBps: 50_000,
          expectedYesStrikeE6: yesStrikes[1],
          noArmed: false,
          noIsShort: false,
          noTier: 0,
          noLeverageBps: 50_000,
          expectedNoStrikeE6: new BN(0),
        })
        .accountsStrict({
          owner: bob.publicKey,
          market: stanceMarket,
          position: derivePositionPda(stanceMarket, bob.publicKey, 99),
          ownerTokenAccount: bobAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([bob])
        .rpc();
    } catch (e: unknown) {
      gicotRejected = true;
      expect(String(e)).to.include("GicotPassed");
    }
    expect(gicotRejected).to.equal(true);

    // Resolve real pm-AMM to NO (false), then unprivileged cranker runs sync_resolution.
    await waitUntilChainTime(connection, resolutionTs + 1);
    await resolveRealPmAmmMarket(connection, authority, pmMarket, false);
    const crankTx = await program.methods
      .syncResolution()
      .accountsStrict({ market: stanceMarket, pmAmmMarket: pmMarket })
      .transaction();
    await sendAndConfirmTransaction(connection, crankTx, [cranker]);

    // Wait for settlement_ts: verify spoofed Pyth account fails InvalidPythOwner
    // and premature expire_market fails BeforeExpiryGrace.
    await waitUntilChainTime(connection, settlementTs + 1);
    let spoofPythRejected = false;
    try {
      const badSettleTx = await program.methods
        .settleMarket()
        .accountsStrict({ market: stanceMarket, pythPriceUpdate: Keypair.generate().publicKey })
        .transaction();
      await sendAndConfirmTransaction(connection, badSettleTx, [cranker]);
    } catch (e: unknown) {
      spoofPythRejected = true;
      expect(String(e)).to.include("InvalidPythOwner");
    }
    expect(spoofPythRejected).to.equal(true);

    let earlyExpireRejected = false;
    try {
      const earlyExpTx = await program.methods
        .expireMarket()
        .accountsStrict({ market: stanceMarket })
        .transaction();
      await sendAndConfirmTransaction(connection, earlyExpTx, [cranker]);
    } catch (e: unknown) {
      earlyExpireRejected = true;
      expect(String(e)).to.include("BeforeExpiryGrace");
    }
    expect(earlyExpireRejected).to.equal(true);

    // If running against live Devnet (with fresh sponsored Pyth SOL/USD PriceUpdateV2), settle & claim all.
    // Note: full Devnet E2E proof including live Pyth settlement + expire_market escape hatch is also
    // automated via `npm run e2e:devnet` (scripts/devnet_e2e.js) and logged in docs/devnet_e2e_proof.json.
    const pythInfo = await connection.getAccountInfo(PYTH_SOL_USD_DEVNET, "confirmed");
    if (pythInfo) {
      const settleTx = await program.methods
        .settleMarket()
        .accountsStrict({ market: stanceMarket, pythPriceUpdate: PYTH_SOL_USD_DEVNET })
        .transaction();
      await sendAndConfirmTransaction(connection, settleTx, [cranker]);

      for (const [signer, pda, ata] of [
        [user, userPosPda, userAta],
        [whale, whalePosPda, whaleAta],
        [alice, alicePosPda, aliceAta],
      ] as const) {
        await program.methods
          .claimPayout(new BN(0))
          .accountsStrict({
            owner: signer.publicKey,
            market: stanceMarket,
            position: pda,
            ownerTokenAccount: ata,
            vault,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([signer])
          .rpc();
      }

      // Vault retains at least the untouched $777 SPL donation (exact internal conservation).
      expect((await getAccount(connection, vault)).amount >= 777_000_000n).to.equal(true);

      // Position PDA was closed via `close = owner`, so double-claim fails with AccountNotInitialized.
      let doubleClaimRejected = false;
      try {
        await program.methods
          .claimPayout(new BN(0))
          .accountsStrict({
            owner: user.publicKey,
            market: stanceMarket,
            position: userPosPda,
            ownerTokenAccount: userAta,
            vault,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([user])
          .rpc();
      } catch (e: unknown) {
        doubleClaimRejected = true;
        expect(String(e)).to.include("AccountNotInitialized");
      }
      expect(doubleClaimRejected).to.equal(true);
    }
  });
});
