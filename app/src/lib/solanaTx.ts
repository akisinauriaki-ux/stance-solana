import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { DEVNET_DUSDC_MINT, SOLANA_DEVNET_RPC, STANCE_PROGRAM_ID } from "../constants";
import type { InjectedSolanaProvider } from "./devnet";
import type { TierIndex } from "../types";

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

// First 8 bytes of sha256("global:arm_stance")
async function armStanceDiscriminator(): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode("global:arm_stance");
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest).slice(0, 8);
}

function u64LE(v: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, v, true);
  return out;
}

function u16LE(v: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, v, true);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function asciiBytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export interface DevnetArmRequest {
  provider: InjectedSolanaProvider;
  ownerBase58: string;
  stanceMarketBase58: string;
  stanceVaultBase58: string;
  positionId: number;
  depositE6: bigint;
  yesArmed: boolean;
  yesIsLong: boolean;
  yesTier: TierIndex;
  yesLevBps: number;
  expectedYesStrikeE6: bigint;
  noArmed: boolean;
  noIsShort: boolean;
  noTier: TierIndex;
  noLevBps: number;
  expectedNoStrikeE6: bigint;
}

export async function buildAndSendArmStanceTx(req: DevnetArmRequest): Promise<string> {
  if (!req.provider.signAndSendTransaction) {
    throw new Error("Connected wallet does not support signAndSendTransaction.");
  }

  const conn = new Connection(SOLANA_DEVNET_RPC, "confirmed");
  const programId = new PublicKey(STANCE_PROGRAM_ID);
  const owner = new PublicKey(req.ownerBase58);
  const market = new PublicKey(req.stanceMarketBase58);
  const vault = new PublicKey(req.stanceVaultBase58);
  const mint = new PublicKey(DEVNET_DUSDC_MINT);

  const [ownerAta] = await PublicKey.findProgramAddress(
    [owner.toBytes(), TOKEN_PROGRAM_ID.toBytes(), mint.toBytes()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  // Check ATA existence up-front so user gets a clear message instead of an opaque simulation error.
  const ataInfo = await conn.getAccountInfo(ownerAta, "confirmed");
  if (!ataInfo) {
    throw new Error(
      `Your Devnet wallet has no dUSDC (${DEVNET_DUSDC_MINT.slice(0, 6)}…) token account yet. Switch to Interactive Demo Mode to simulate instantly, or see docs/DEVNET_DEPLOYMENTS.md for verified multi-wallet Devnet TXs.`,
    );
  }

  const posIdBytes = u64LE(BigInt(req.positionId));
  const [positionPda] = await PublicKey.findProgramAddress(
    [asciiBytes("stance_pos"), market.toBytes(), owner.toBytes(), posIdBytes],
    programId,
  );

  const disc = await armStanceDiscriminator();
  const payload = concatBytes(
    disc,
    posIdBytes,
    u64LE(req.depositE6),
    new Uint8Array([req.yesArmed ? 1 : 0]),
    new Uint8Array([req.yesIsLong ? 1 : 0]),
    new Uint8Array([req.yesTier]),
    u16LE(req.yesLevBps),
    u64LE(req.expectedYesStrikeE6),
    new Uint8Array([req.noArmed ? 1 : 0]),
    new Uint8Array([req.noIsShort ? 1 : 0]),
    new Uint8Array([req.noTier]),
    u16LE(req.noLevBps),
    u64LE(req.expectedNoStrikeE6),
  );

  const ix = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: positionPda, isSigner: false, isWritable: true },
      { pubkey: ownerAta, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: payload,
  });

  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(ix);
  const res = await req.provider.signAndSendTransaction(tx, { preflightCommitment: "confirmed" });
  return typeof res === "string" ? res : res.signature;
}
