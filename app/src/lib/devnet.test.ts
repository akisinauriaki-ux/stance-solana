import { describe, expect, it } from "vitest";
import {
  decodeBase64ToBytes,
  decodePythPriceE6,
  decodeStanceMarket,
  formatSolanaWalletError,
} from "./devnet";

function buildPythUpdateBytes(opts: {
  len?: number;
  verificationLevel?: number;
  price: bigint;
  expo: number;
}): Uint8Array {
  const bytes = new Uint8Array(opts.len ?? 133);
  bytes[40] = opts.verificationLevel ?? 1;
  if (bytes.length >= 93) {
    const view = new DataView(bytes.buffer);
    view.setBigInt64(73, opts.price, true);
    view.setInt32(89, opts.expo, true);
  }
  return bytes;
}

function buildStanceMarketBytes(opts: {
  phaseIdx: number;
  yesStrikes: [bigint, bigint, bigint];
  noStrikes: [bigint, bigint, bigint];
  totalDepositedE6: bigint;
  totalClaimedE6: bigint;
}): Uint8Array {
  const bytes = new Uint8Array(516);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(240, opts.yesStrikes[0], true);
  view.setBigUint64(248, opts.yesStrikes[1], true);
  view.setBigUint64(256, opts.yesStrikes[2], true);
  view.setBigUint64(264, opts.noStrikes[0], true);
  view.setBigUint64(272, opts.noStrikes[1], true);
  view.setBigUint64(280, opts.noStrikes[2], true);
  bytes[288] = opts.phaseIdx;
  view.setBigUint64(498, opts.totalDepositedE6, true);
  view.setBigUint64(506, opts.totalClaimedE6, true);
  return bytes;
}

describe("devnet binary decoders", () => {
  it("decodes base64 payloads into exact byte arrays", () => {
    const decoded = decodeBase64ToBytes("U3RhbmNl");
    expect(Array.from(decoded)).toEqual([83, 116, 97, 110, 99, 101]);
  });

  it("decodes Pyth PriceUpdateV2 across negative exponents and rejects invalid accounts", () => {
    // expo = -8 (Solana Devnet SOL/USD convention): 6271549599 * 10^-8 -> 62_715_495 micro-USD
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: 6271549599n, expo: -8 }))).toBe(
      62_715_495n,
    );
    // expo = -6 passthrough
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: 62_700_000n, expo: -6 }))).toBe(
      62_700_000n,
    );
    // expo = -4 scales up by 10^2
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: 627_000n, expo: -4 }))).toBe(
      62_700_000n,
    );

    // Rejects truncated account, non-Full verification level, non-positive price, bad exponent
    expect(decodePythPriceE6(new Uint8Array(132))).toBeNull();
    expect(
      decodePythPriceE6(buildPythUpdateBytes({ verificationLevel: 0, price: 6271549599n, expo: -8 })),
    ).toBeNull();
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: 0n, expo: -8 }))).toBeNull();
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: -5n, expo: -8 }))).toBeNull();
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: 100n, expo: -19 }))).toBeNull();
    expect(decodePythPriceE6(buildPythUpdateBytes({ price: 100n, expo: 1 }))).toBeNull();
  });

  it("decodes StanceMarket Borsh account layout across all 5 phases", () => {
    const phases = ["Open", "ActivatedYes", "ActivatedNo", "Settled", "ExpiredRefund"] as const;
    phases.forEach((expectedPhase, idx) => {
      const bytes = buildStanceMarketBytes({
        phaseIdx: idx,
        yesStrikes: [65_000_000n, 67_055_251n, 70_000_000n],
        noStrikes: [59_000_000n, 56_000_000n, 52_000_000n],
        totalDepositedE6: 650_000_000n,
        totalClaimedE6: 650_000_000n,
      });
      const decoded = decodeStanceMarket("A2cryU5BL6aknqQw29Bu2Naj5VcvoErRgHivNXGdt5nu", bytes);
      expect(decoded).toEqual({
        stanceMarket: "A2cryU5BL6aknqQw29Bu2Naj5VcvoErRgHivNXGdt5nu",
        phase: expectedPhase,
        totalDepositedE6: 650_000_000n,
        totalClaimedE6: 650_000_000n,
        yesStrikesE6: [65_000_000n, 67_055_251n, 70_000_000n],
        noStrikesE6: [59_000_000n, 56_000_000n, 52_000_000n],
      });
    });

    // Unknown phase index falls back cleanly to "Open"; short buffer returns null
    const unknownPhase = decodeStanceMarket(
      "MockAddr",
      buildStanceMarketBytes({
        phaseIdx: 99,
        yesStrikes: [1n, 2n, 3n],
        noStrikes: [1n, 2n, 3n],
        totalDepositedE6: 10n,
        totalClaimedE6: 0n,
      }),
    );
    expect(unknownPhase?.phase).toBe("Open");
    expect(decodeStanceMarket("MockAddr", new Uint8Array(515))).toBeNull();
  });

  it("formats wallet errors consistently", () => {
    expect(formatSolanaWalletError({ code: 4001 })).toBe("Wallet request cancelled in extension.");
    const longMsg = "x".repeat(220);
    expect(formatSolanaWalletError({ message: longMsg })).toHaveLength(160);
    expect(formatSolanaWalletError(null)).toContain("Interactive Demo Mode");
  });
});
