import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Address, type Hash, type Hex, encodePacked, parseEther } from "viem";
import { describe, expect, it } from "vitest";
import { EthFill, type EthFillChain, decodeEthFillOrder, encodeEthFillOrder } from "../src/ethFill.ts";

const KEEPER = "0x00000000000000000000000000000000000000ee" as Address;
const USER = "0x00000000000000000000000000000000000000aa" as Address;
const WETH = "0x00000000000000000000000000000000000000e7" as Address;
const USDC = "0x0000000000000000000000000000000000000c0c" as Address;
const OTHER = "0x0000000000000000000000000000000000000bad" as Address;
const QUOTER = "0x000000000000000000000000000000000000000f" as Address;
const path = (out: Address) => encodePacked(["address", "uint24", "address"], [WETH, 500, out]);

function setup(opts: { quote?: bigint; stock?: bigint; txs?: { hash: Hash; value: bigint; input: Hex }[]; failTransfer?: boolean } = {}) {
  const sent: string[] = [];
  const chain: EthFillChain = {
    getBlockNumber: async () => 10n,
    getBlockTransactions: async (block) => (block === 10n ? (opts.txs ?? []).map((t) => ({ ...t, from: USER, to: KEEPER })) : []),
    receiptStatus: async () => "success",
    read: async () => (opts.stock ?? 10_000_000_000n) as never,
    simulate: async () => [opts.quote ?? 3_000_000_000n] as never,
    transfer: async (token, to, amount) => {
      if (opts.failTransfer) throw new Error("rpc down");
      sent.push(`transfer ${token} ${to} ${amount}`);
      return "0x01" as Hash;
    },
    sendEth: async (to, value) => {
      sent.push(`refund ${to} ${value}`);
      return "0x02" as Hash;
    },
  };
  const statePath = join(mkdtempSync(join(tmpdir(), "ethfill-")), "state.json");
  // Start one block back so block 10 is read.
  const fill = () => new EthFill(chain, KEEPER, { weth: WETH, v3Quoter: QUOTER, v4Quoter: null, tokens: [USDC], feeBps: 0, maxWei: parseEther("1"), statePath }, () => {});
  return { chain, sent, statePath, fill };
}

const order = (minOut: bigint, token: Address = USDC) => encodeEthFillOrder({ venue: 3, v3Path: path(token), v4Path: [], tokenOut: token, minOut });

describe("ETH fill", () => {
  it("encodes and decodes an order, and ignores other data", () => {
    expect(decodeEthFillOrder(order(5n))?.minOut).toBe(5n);
    expect(decodeEthFillOrder("0x12345678")).toBeNull();
  });

  it("pays the quoted token once, and never twice across a restart", async () => {
    const s = setup({ txs: [{ hash: "0xa1", value: parseEther("1"), input: order(2_900_000_000n) }] });
    const first = s.fill();
    // First run starts at the head (block 10) and reads it.
    expect((await first.step(false)).map((e) => e.kind)).toEqual(["paid"]);
    expect(s.sent.map((x) => x.toLowerCase())).toEqual([`transfer ${USDC} ${USER} 3000000000`.toLowerCase()]);
    const again = s.fill();
    expect(await again.step(false)).toEqual([]);
    expect(s.sent).toHaveLength(1);
  });

  it("refunds when the price falls below the minimum, the token is not offered, or stock is short", async () => {
    const below = setup({ quote: 1n, txs: [{ hash: "0xb1", value: 10n, input: order(5n) }] });
    expect((await below.fill().step(false))[0]).toMatchObject({ kind: "refunded", reason: "price moved below the minimum" });
    const other = setup({ txs: [{ hash: "0xb2", value: 10n, input: order(1n, OTHER) }] });
    expect((await other.fill().step(false))[0]).toMatchObject({ kind: "refunded", reason: "token not offered" });
    const short = setup({ stock: 1n, txs: [{ hash: "0xb3", value: 10n, input: order(1n) }] });
    expect((await short.fill().step(false))[0]).toMatchObject({ kind: "refunded", reason: "out of stock" });
  });

  it("leaves a failed payout as stuck and never retries it", async () => {
    const s = setup({ failTransfer: true, txs: [{ hash: "0xc1", value: 10n, input: order(1n) }] });
    expect((await s.fill().step(false))[0]).toMatchObject({ kind: "stuck" });
    expect(await s.fill().step(false)).toEqual([]);
  });

  it("does nothing while halted", async () => {
    const s = setup({ txs: [{ hash: "0xd1", value: 10n, input: order(1n) }] });
    expect(await s.fill().step(true)).toEqual([]);
    expect(s.sent).toEqual([]);
  });
});
