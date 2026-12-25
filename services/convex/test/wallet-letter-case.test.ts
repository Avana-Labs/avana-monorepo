import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { shortWallet } from "../convex/lib/format";
import { rankHolders, rankLoopers } from "../convex/lib/holders";

const WALLET = "0x3744da57184575064838bbc87a0fc791f5e5d8dd";

describe("a wallet written in two letter cases", () => {
  it("short labels use the checksummed form", () => {
    const checksummed = getAddress(WALLET);
    expect(shortWallet(WALLET)).toBe(`${checksummed.slice(0, 6)}…${checksummed.slice(-4)}`);
    expect(shortWallet(checksummed)).toBe(shortWallet(WALLET));
    expect(shortWallet("not an address")).toBe("not an…ress");
  });

  it("is one Top Loopers row, its pledges and debt added up", () => {
    const top = rankLoopers(
      [
        { holder: WALLET, collateralUsd: 1_000, debtUsd: 0, lastActivityAt: 1 },
        { holder: getAddress(WALLET), collateralUsd: 3_000, debtUsd: 2_000, lastActivityAt: 2 },
      ],
      { limit: 10, offset: 0 },
    );
    expect(top.rows).toHaveLength(1);
    expect(top.rows[0]).toMatchObject({ address: getAddress(WALLET), amountUsd: 4_000, debtUsd: 2_000, leverage: 2, lastActivityAt: 2 });
  });

  it("is one Top Depositors row, its amounts added up", () => {
    const top = rankHolders(
      [
        { holder: WALLET, amount: 1_000_000n, lastActivityAt: 1 },
        { holder: getAddress(WALLET), amount: 3_000_000n, lastActivityAt: 2 },
        { holder: "0x00000000000000000000000000000000000000aa", amount: 1_000_000n, lastActivityAt: 3 },
      ],
      { decimals: 6, priceUsd8: 100_000_000n, limit: 10, offset: 0, leverage: false },
    );
    expect(top.total).toBe(2);
    expect(top.rows).toHaveLength(2);
    expect(top.rows[0]).toMatchObject({ address: getAddress(WALLET), amountUsd: 4, lastActivityAt: 2 });
  });
});
