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

const MARKET_SEED = Buffer.from("stance_market");
const VAULT_SEED = Buffer.from("stance_vault");
const POSITION_SEED = Buffer.from("stance_pos");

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

function deriveStanceMarketPda(pmAmmMarket: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [MARKET_SEED, pmAmmMarket.toBuffer()],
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
 * Helper to create a real live EwanSpark/pmAMM Market + Pool against the cloned Devnet bytecode.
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

describe("Stance — Anchor 0.31.1 On-Chain Vault x Live Cloned EwanSpark/pmAMM", () => {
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

  // Exact Go pricing.ComputeThreeTierStrikes(185_000_000, 600_000, [0.10, 0.18, 0.28]):
  // 0.60 * F_YES + 0.40 * F_NO === $185.000000 for every tier!
  const yesStrikes = [new BN(192_400_000), new BN(198_320_000), new BN(205_720_000)];
  const noStrikes = [new BN(173_900_000), new BN(165_020_000), new BN(153_920_000)];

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

    await mintTo(connection, authority, usdcMint, authorityAta, authority, 5_000_000_000n); // $5,000
    await mintTo(connection, authority, usdcMint, userAta, authority, 1_000_000_000n);      // $1,000
    await mintTo(connection, authority, usdcMint, whaleAta, authority, 5_000_000_000n);     // $5,000
    await mintTo(connection, authority, usdcMint, aliceAta, authority, 2_000_000_000n);     // $2,000
    await mintTo(connection, authority, usdcMint, bobAta, authority, 1_000_000_000n);       // $1,000
  });

  it("rejects spoofed pm-AMM accounts not owned by canonical EwanSpark/pmAMM program", async () => {
    const fakeMarket = Keypair.generate();
    const fakePool = Keypair.generate();
    const stanceMarket = deriveStanceMarketPda(fakeMarket.publicKey);
    const vault = deriveStanceVaultPda(stanceMarket);
    const now = await getChainTime(connection);

    let failed = false;
    try {
      await program.methods
        .initializeMarket(
          new BN(now + 10),
          new BN(now + 30),
          new BN(185_000_000),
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
    } catch (e: any) {
      failed = true;
      expect(String(e)).to.include("InvalidPmAmmOwner");
    }
    expect(failed).to.equal(true);
  });

  it("runs exact $150 vs $1,000 Defense test, pre-GICOT disarm, GICOT cutoff, dead-branch 100% refund & double-claim rejection", async () => {
    const now0 = await getChainTime(connection);
    const gicotTs = now0 + 22;
    const resolutionTs = now0 + 26;
    const settlementTs = now0 + 28;

    const { pmMarket, pmPool } = await createRealPmAmmMarketAndPool(
      connection,
      authority,
      usdcMint,
      authorityAta,
      resolutionTs,
      "SOL Spot ETF Approved?",
      6000
    );
    const stanceMarket = deriveStanceMarketPda(pmMarket);
    const vault = deriveStanceVaultPda(stanceMarket);

    await program.methods
      .initializeMarket(
        new BN(gicotTs),
        new BN(settlementTs),
        new BN(185_000_000),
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

    // Authority can refresh strikes before GICOT; unauthorized wallet MUST fail!
    await program.methods
      .updateStrikes(new BN(185_000_000), yesStrikes, noStrikes)
      .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
      .signers([authority])
      .rpc();
    let badUpdateRejected = false;
    try {
      await program.methods
        .updateStrikes(new BN(185_000_000), yesStrikes, noStrikes)
        .accountsStrict({ authority: bob.publicKey, market: stanceMarket })
        .signers([bob])
        .rpc();
    } catch (e: any) {
      badUpdateRejected = true;
      expect(String(e)).to.include("Unauthorized");
    }
    expect(badUpdateRejected).to.equal(true);

    // Adversarial parameter checks: zero deposit and invalid leverage MUST fail!
    for (const [label, badParams, errName] of [
      [
        "zero deposit",
        {
          depositU64: new BN(0),
          yesArmed: true, yesIsLong: true, yesTier: 0, yesLeverageBps: 50_000,
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000,
        },
        "InvalidDeposit",
      ],
      [
        "excess leverage 6x",
        {
          depositU64: new BN(10_000_000),
          yesArmed: true, yesIsLong: true, yesTier: 0, yesLeverageBps: 60_000,
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000,
        },
        "InvalidLeverage",
      ],
      [
        "no branch armed",
        {
          depositU64: new BN(10_000_000),
          yesArmed: false, yesIsLong: true, yesTier: 0, yesLeverageBps: 50_000,
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000,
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
      } catch (e: any) {
        rejected = true;
        expect(String(e), label).to.include(errName);
      }
      expect(rejected, label).to.equal(true);
    }

    // Wrong SPL mint spoof attack MUST revert with InvalidCollateralMint!
    const fakeMint = await createMint(connection, authority, authority.publicKey, null, 6);
    const bobFakeAta = (await getOrCreateAssociatedTokenAccount(connection, authority, fakeMint, bob.publicKey)).address;
    await mintTo(connection, authority, fakeMint, bobFakeAta, authority, 50_000_000n);
    let wrongMintRejected = false;
    try {
      await program.methods
        .armStance(new BN(888), {
          depositU64: new BN(10_000_000),
          yesArmed: true, yesIsLong: true, yesTier: 0, yesLeverageBps: 50_000,
          noArmed: false, noIsShort: false, noTier: 0, noLeverageBps: 50_000,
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
    } catch (e: any) {
      wrongMintRejected = true;
      expect(String(e)).to.include("InvalidCollateralMint");
    }
    expect(wrongMintRejected).to.equal(true);

    // User arms $150 Defense (NO Short, Fair tier=1, 5x).
    const userPosPda = derivePositionPda(stanceMarket, user.publicKey, 0);
    const userBalBefore = (await getAccount(connection, userAta)).amount;
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(150_000_000),
        yesArmed: false,
        yesIsLong: false,
        yesTier: 0,
        yesLeverageBps: 50_000,
        noArmed: true,
        noIsShort: true,
        noTier: 1,
        noLeverageBps: 50_000,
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

    // Whale arms $1,000 Counterparty (NO Long, Fair tier=1, 5x).
    const whalePosPda = derivePositionPda(stanceMarket, whale.publicKey, 0);
    const whaleBalBefore = (await getAccount(connection, whaleAta)).amount;
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(1_000_000_000),
        yesArmed: false,
        yesIsLong: false,
        yesTier: 0,
        yesLeverageBps: 50_000,
        noArmed: true,
        noIsShort: false,
        noTier: 1,
        noLeverageBps: 50_000,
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

    // Alice arms $250 Offense-only (YES Long, Fair tier=1, 5x) -> will be dead branch when NO wins!
    const alicePosPda = derivePositionPda(stanceMarket, alice.publicKey, 0);
    const aliceBalBefore = (await getAccount(connection, aliceAta)).amount;
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(250_000_000),
        yesArmed: true,
        yesIsLong: true,
        yesTier: 1,
        yesLeverageBps: 50_000,
        noArmed: false,
        noIsShort: false,
        noTier: 0,
        noLeverageBps: 50_000,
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

    // Cross-wallet theft probe: bob tries to disarm user's position -> MUST fail!
    let stealDisarmRejected = false;
    try {
      await program.methods
        .disarmStance(new BN(0))
        .accountsStrict({
          owner: bob.publicKey,
          market: stanceMarket,
          position: userPosPda,
          ownerTokenAccount: bobAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([bob])
        .rpc();
    } catch {
      stealDisarmRejected = true;
    }
    expect(stealDisarmRejected).to.equal(true);

    // Bob arms $100 Dual Stance then disarms cleanly before GICOT -> 100% refund & pool rollback!
    const bobPosPda = derivePositionPda(stanceMarket, bob.publicKey, 0);
    const bobBalBefore = (await getAccount(connection, bobAta)).amount;
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(100_000_000),
        yesArmed: true,
        yesIsLong: true,
        yesTier: 1,
        yesLeverageBps: 50_000,
        noArmed: true,
        noIsShort: true,
        noTier: 1,
        noLeverageBps: 50_000,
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

    // Wait past GICOT cutoff -> late sniper arm MUST fail with GicotPassed!
    await waitUntilChainTime(connection, gicotTs + 1);
    const sniperPosPda = derivePositionPda(stanceMarket, bob.publicKey, 99);
    let gicotRejected = false;
    try {
      await program.methods
        .armStance(new BN(99), {
          depositU64: new BN(10_000_000),
          yesArmed: true,
          yesIsLong: true,
          yesTier: 1,
          yesLeverageBps: 50_000,
          noArmed: false,
          noIsShort: false,
          noTier: 0,
          noLeverageBps: 50_000,
        })
        .accountsStrict({
          owner: bob.publicKey,
          market: stanceMarket,
          position: sniperPosPda,
          ownerTokenAccount: bobAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([bob])
        .rpc();
    } catch (e: any) {
      gicotRejected = true;
      expect(String(e)).to.include("GicotPassed");
    }
    expect(gicotRejected).to.equal(true);

    // Sync before pm-AMM resolves MUST fail with PmAmmNotResolved!
    let earlySyncRejected = false;
    try {
      await program.methods
        .syncResolution()
        .accountsStrict({ market: stanceMarket, pmAmmMarket: pmMarket })
        .rpc();
    } catch (e: any) {
      earlySyncRejected = true;
      expect(String(e)).to.include("PmAmmNotResolved");
    }
    expect(earlySyncRejected).to.equal(true);

    // Wait for pm-AMM resolution_time, resolve REAL pm-AMM to NO (false), then permissionless crank!
    await waitUntilChainTime(connection, resolutionTs + 1);
    await resolveRealPmAmmMarket(connection, authority, pmMarket, false);

    // Permissionless crank: completely unprivileged `cranker` wallet syncs resolution!
    const crankTx = await program.methods
      .syncResolution()
      .accountsStrict({ market: stanceMarket, pmAmmMarket: pmMarket })
      .transaction();
    await sendAndConfirmTransaction(connection, crankTx, [cranker]);

    // Wait for settlement_ts; verify unauthorized settle & zero price both fail before real settle!
    await waitUntilChainTime(connection, settlementTs + 1);
    let badSettleRejected = false;
    try {
      await program.methods
        .settleMarket(new BN(132_016_000))
        .accountsStrict({ authority: bob.publicKey, market: stanceMarket })
        .signers([bob])
        .rpc();
    } catch (e: any) {
      badSettleRejected = true;
      expect(String(e)).to.include("Unauthorized");
    }
    expect(badSettleRejected).to.equal(true);

    let zeroPriceRejected = false;
    try {
      await program.methods
        .settleMarket(new BN(0))
        .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
        .signers([authority])
        .rpc();
    } catch (e: any) {
      zeroPriceRejected = true;
      expect(String(e)).to.include("InvalidSettlementPrice");
    }
    expect(zeroPriceRejected).to.equal(true);

    const crashPrice = Math.floor((165_020_000 * 80) / 100);
    await program.methods
      .settleMarket(new BN(crashPrice))
      .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
      .signers([authority])
      .rpc();

    // Claim payouts for User, Whale, and Alice (dead branch).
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

    await program.methods
      .claimPayout(new BN(0))
      .accountsStrict({
        owner: whale.publicKey,
        market: stanceMarket,
        position: whalePosPda,
        ownerTokenAccount: whaleAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([whale])
      .rpc();

    await program.methods
      .claimPayout(new BN(0))
      .accountsStrict({
        owner: alice.publicKey,
        market: stanceMarket,
        position: alicePosPda,
        ownerTokenAccount: aliceAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([alice])
      .rpc();

    // Verify exact payouts:
    // User deposited $150 -> received $300 (+$150 net)
    // Whale deposited $1,000 -> received $850 (-$150 net, $850 unmatched safely returned)
    // Alice deposited $250 (YES dead branch) -> received $250 ($0 net, 100% refund!)
    expect((await getAccount(connection, userAta)).amount - userBalBefore).to.equal(150_000_000n);
    expect(whaleBalBefore - (await getAccount(connection, whaleAta)).amount).to.equal(150_000_000n);
    expect((await getAccount(connection, aliceAta)).amount).to.equal(aliceBalBefore);
    expect((await getAccount(connection, vault)).amount).to.equal(0n);

    // Double-claim MUST revert with AlreadyClaimed!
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
    } catch (e: any) {
      doubleClaimRejected = true;
      expect(String(e)).to.include("AlreadyClaimed");
    }
    expect(doubleClaimRejected).to.equal(true);
  });

  it("proves 1-deposit Dual Stance (YES+NO) reuse, multi-ticket position_id, and direct SPL donation immunity", async () => {
    const now0 = await getChainTime(connection);
    const gicotTs = now0 + 14;
    const resolutionTs = now0 + 18;
    const settlementTs = now0 + 20;

    const { pmMarket, pmPool } = await createRealPmAmmMarketAndPool(
      connection,
      authority,
      usdcMint,
      authorityAta,
      resolutionTs,
      "FOMC 25bps Rate Cut?",
      5200
    );
    const stanceMarket = deriveStanceMarketPda(pmMarket);
    const vault = deriveStanceVaultPda(stanceMarket);

    await program.methods
      .initializeMarket(
        new BN(gicotTs),
        new BN(settlementTs),
        new BN(185_000_000),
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

    // Authority can refresh strikes before GICOT; unauthorized wallet MUST fail!
    await program.methods
      .updateStrikes(new BN(185_000_000), yesStrikes, noStrikes)
      .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
      .signers([authority])
      .rpc();
    let badUpdateRejected = false;
    try {
      await program.methods
        .updateStrikes(new BN(185_000_000), yesStrikes, noStrikes)
        .accountsStrict({ authority: bob.publicKey, market: stanceMarket })
        .signers([bob])
        .rpc();
    } catch (e: any) {
      badUpdateRejected = true;
      expect(String(e)).to.include("Unauthorized");
    }
    expect(badUpdateRejected).to.equal(true);

    const aliceBalBefore = (await getAccount(connection, aliceAta)).amount;
    const whaleBalBefore = (await getAccount(connection, whaleAta)).amount;

    // Alice Ticket #0: $500 1-deposit Dual Stance (YES Long 5x Fair + NO Short 5x Fair).
    const aliceT0 = derivePositionPda(stanceMarket, alice.publicKey, 0);
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(500_000_000),
        yesArmed: true,
        yesIsLong: true,
        yesTier: 1,
        yesLeverageBps: 50_000,
        noArmed: true,
        noIsShort: true,
        noTier: 1,
        noLeverageBps: 50_000,
      })
      .accountsStrict({
        owner: alice.publicKey,
        market: stanceMarket,
        position: aliceT0,
        ownerTokenAccount: aliceAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([alice])
      .rpc();

    // Alice Ticket #1 (Multi-ticket same wallet!): $200 Defense-only (NO Short 2x Safe).
    const aliceT1 = derivePositionPda(stanceMarket, alice.publicKey, 1);
    await program.methods
      .armStance(new BN(1), {
        depositU64: new BN(200_000_000),
        yesArmed: false,
        yesIsLong: false,
        yesTier: 0,
        yesLeverageBps: 50_000,
        noArmed: true,
        noIsShort: true,
        noTier: 0,
        noLeverageBps: 20_000,
      })
      .accountsStrict({
        owner: alice.publicKey,
        market: stanceMarket,
        position: aliceT1,
        ownerTokenAccount: aliceAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([alice])
      .rpc();

    // Whale takes counterparty $500 YES Short 5x Fair.
    const whaleT0 = derivePositionPda(stanceMarket, whale.publicKey, 0);
    await program.methods
      .armStance(new BN(0), {
        depositU64: new BN(500_000_000),
        yesArmed: true,
        yesIsLong: false,
        yesTier: 1,
        yesLeverageBps: 50_000,
        noArmed: false,
        noIsShort: false,
        noTier: 0,
        noLeverageBps: 50_000,
      })
      .accountsStrict({
        owner: whale.publicKey,
        market: stanceMarket,
        position: whaleT0,
        ownerTokenAccount: whaleAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([whale])
      .rpc();

    // Donation attack probe: directly transfer $777 USDC straight to vault PDA bypassing arm_stance!
    await transfer(connection, authority, authorityAta, vault, authority.publicKey, 777_000_000n);

    // Resolve real EwanSpark/pmAMM to YES (true) and settle at +10% above F_YES[1] (+50% transfer = $250).
    await waitUntilChainTime(connection, resolutionTs + 1);
    await resolveRealPmAmmMarket(connection, authority, pmMarket, true);

    // Permissionless crank: completely unprivileged `cranker` wallet syncs resolution!
    const crankTx = await program.methods
      .syncResolution()
      .accountsStrict({ market: stanceMarket, pmAmmMarket: pmMarket })
      .transaction();
    await sendAndConfirmTransaction(connection, crankTx, [cranker]);

    await waitUntilChainTime(connection, settlementTs + 1);
    const pumpPrice = Math.floor((198_320_000 * 110) / 100);
    await program.methods
      .settleMarket(new BN(pumpPrice))
      .accountsStrict({ authority: authority.publicKey, market: stanceMarket })
      .signers([authority])
      .rpc();

    // Claim Alice T0 (Dual -> YES active -> +$250 profit => $750), Alice T1 (NO dead -> $200 refund), Whale (-$250 => $250).
    await program.methods
      .claimPayout(new BN(0))
      .accountsStrict({
        owner: alice.publicKey,
        market: stanceMarket,
        position: aliceT0,
        ownerTokenAccount: aliceAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([alice])
      .rpc();

    await program.methods
      .claimPayout(new BN(1))
      .accountsStrict({
        owner: alice.publicKey,
        market: stanceMarket,
        position: aliceT1,
        ownerTokenAccount: aliceAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([alice])
      .rpc();

    await program.methods
      .claimPayout(new BN(0))
      .accountsStrict({
        owner: whale.publicKey,
        market: stanceMarket,
        position: whaleT0,
        ownerTokenAccount: whaleAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([whale])
      .rpc();

    // Alice net = +$250.000000; Whale net = -$250.000000; Vault retains exactly the $777 untouched donation!
    expect((await getAccount(connection, aliceAta)).amount - aliceBalBefore).to.equal(250_000_000n);
    expect(whaleBalBefore - (await getAccount(connection, whaleAta)).amount).to.equal(250_000_000n);
    expect((await getAccount(connection, vault)).amount).to.equal(777_000_000n);
  });
});
