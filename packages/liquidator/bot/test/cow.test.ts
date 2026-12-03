// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The CoW inventory sales: a queue per token pair, one VaultRelayer approval, a sell order of the quoted amount less
// the slippage, signed EIP-712 by the keystore with no partner fee, followed until filled, expired or cancelled; dust
// and costly sales wait; nothing is placed while halted.

import { describe, expect, it } from "vitest";
import { type Address, type Hex, getAddress, keccak256, maxUint256, toBytes, verifyTypedData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { ReadCall, WriteCall } from "../src/chain.ts";
import { COW_APP_DATA, COW_ORDER_TYPES, COW_SETTLEMENT, COW_VAULT_RELAYER, type CowApi, CowInventory, type CowOrder, type CowSettings, cowApiUrl } from "../src/cow.ts";

const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const USDC = addr(0xc0);
const WETH = addr(0xc1);
const USDT = addr(0xc2);

const settings: CowSettings = { apiUrl: "https://api.cow.fi/base", slippageBps: 100, maxFeeBps: 100, validitySeconds: 1800, minSell: new Map(), retryMs: 60_000 };

function world() {
  // The keystore stand-in is made at run time; no key is stored anywhere.
  const signer = privateKeyToAccount(generatePrivateKey());
  const balances = new Map<string, bigint>([[WETH, 2n * 10n ** 18n], [USDT, 5_000n * 10n ** 6n]]);
  const allowances = new Map<string, bigint>();
  const sent: WriteCall[] = [];
  const chain = {
    async read<T>(c: ReadCall): Promise<T> {
      if (c.functionName === "balanceOf") return (balances.get(c.address) ?? 0n) as T;
      if (c.functionName === "allowance") return (allowances.get(c.address) ?? 0n) as T;
      throw new Error(`unexpected read ${c.functionName}`);
    },
    async send(c: WriteCall) {
      sent.push(c);
      allowances.set(c.address, maxUint256);
      return `0x${"11".repeat(32)}` as const;
    },
  };
  const posted: { order: CowOrder; signature: Hex; appData: string; quoteId: number | null }[] = [];
  const statuses = new Map<string, string>();
  const api = {
    quoteFee: 10n ** 15n,
    quoteError: null as Error | null,
    quotes: 0,
    async quote(p: { sellToken: Address; amount: bigint; appData: string; appDataHash: Hex }) {
      api.quotes++;
      if (api.quoteError) throw api.quoteError;
      expect(p.appDataHash).toBe(keccak256(toBytes(p.appData)));
      // One WETH buys 3,000 USDC; the fee is taken from the amount sold.
      const sellAmount = p.amount - api.quoteFee;
      return { sellAmount, feeAmount: api.quoteFee, buyAmount: (sellAmount * 3_000n * 10n ** 6n) / 10n ** 18n, id: 77 };
    },
    async post(order: CowOrder, p: { appData: string; signature: Hex; quoteId: number | null }) {
      posted.push({ order, ...p });
      const id = `0x${posted.length.toString(16).padStart(112, "0")}`;
      statuses.set(id, "open");
      return id;
    },
    async status(orderId: string) {
      return { status: statuses.get(orderId) ?? "open", executedBuyAmount: statuses.get(orderId) === "fulfilled" ? 5n : 0n };
    },
  };
  let now = 1_700_000_000_000;
  const clock = { now: () => now, advance: (ms: number) => (now += ms) };
  const inventory = (s: CowSettings = settings) => new CowInventory(s, 8453, chain, signer, api as unknown as CowApi, () => {}, clock.now);
  return { signer, balances, allowances, sent, posted, statuses, api, clock, inventory };
}

describe("cowApiUrl", () => {
  it("names the order book of each chain CoW trades on, and none for a local chain", () => {
    expect(cowApiUrl(1)).toBe("https://api.cow.fi/mainnet");
    expect(cowApiUrl(8453)).toBe("https://api.cow.fi/base");
    expect(cowApiUrl(31337)).toBeNull();
    expect(cowApiUrl(31337, "http://localhost:8080/")).toBe("http://localhost:8080");
  });
});

describe("CowInventory", () => {
  it("approves the VaultRelayer once and places a signed sell order of the seized amount, with no partner fee", async () => {
    const w = world();
    const inv = w.inventory();
    inv.record({ token: WETH, amount: 10n ** 18n, buyToken: USDC });
    inv.record({ token: WETH, amount: 5n * 10n ** 17n, buyToken: USDC });
    inv.record({ token: USDC, amount: 10n ** 6n, buyToken: USDC }); // already the debt asset
    expect(inv.pending().queued).toEqual([{ token: WETH, amount: 15n * 10n ** 17n, buyToken: USDC }]);

    const events = await inv.step(false);
    expect(w.sent.map((c) => [c.address, c.functionName, c.args])).toEqual([[WETH, "approve", [COW_VAULT_RELAYER, maxUint256]]]);
    expect(w.posted).toHaveLength(1);
    const { order, signature, appData, quoteId } = w.posted[0]!;
    expect(order).toMatchObject({
      sellToken: WETH,
      buyToken: USDC,
      receiver: w.signer.address,
      sellAmount: 15n * 10n ** 17n,
      feeAmount: 0n,
      kind: "sell",
      partiallyFillable: false,
      sellTokenBalance: "erc20",
      buyTokenBalance: "erc20",
      appData: keccak256(toBytes(COW_APP_DATA)),
    });
    // 1.499 WETH at 3,000 USDC, less 1 %.
    expect(order.buyAmount).toBe((4_497n * 10n ** 6n * 9_900n) / 10_000n);
    expect(order.validTo).toBe(Math.floor(w.clock.now() / 1000) + 1800);
    expect(JSON.parse(appData)).toEqual({ appCode: "avana-keeper", metadata: {}, version: "1.3.0" });
    expect(quoteId).toBe(77);
    const valid = await verifyTypedData({
      address: w.signer.address,
      domain: { name: "Gnosis Protocol", version: "v2", chainId: 8453, verifyingContract: COW_SETTLEMENT },
      types: COW_ORDER_TYPES,
      primaryType: "Order",
      message: order,
      signature,
    });
    expect(valid).toBe(true);
    expect(events).toEqual([{ kind: "placed", token: WETH, buyToken: USDC, orderId: expect.any(String), sellAmount: order.sellAmount, buyAmount: order.buyAmount }]);
    expect(inv.pending().queued).toEqual([]);

    // A second sale of the same token needs no new approval.
    inv.record({ token: USDT, amount: 10n ** 6n * 100n, buyToken: USDC });
    await inv.step(false);
    expect(w.sent).toHaveLength(2); // USDT's own approval only
  });

  it("follows an open order, puts an expired one back in the queue and places it again", async () => {
    const w = world();
    const inv = w.inventory();
    inv.record({ token: WETH, amount: 10n ** 18n, buyToken: USDC });
    await inv.step(false);
    const [first] = inv.pending().open;
    // Still open: nothing new is placed for the pair.
    expect(await inv.step(false)).toEqual([]);
    w.statuses.set(first!.orderId, "expired");
    const events = await inv.step(false);
    expect(events.map((e) => e.kind)).toEqual(["expired", "placed"]);
    expect(w.posted).toHaveLength(2);
    const [second] = inv.pending().open;
    w.statuses.set(second!.orderId, "fulfilled");
    expect(await inv.step(false)).toEqual([{ kind: "filled", token: WETH, buyToken: USDC, orderId: second!.orderId, executedBuyAmount: 5n }]);
    expect(inv.pending()).toEqual({ queued: [], open: [] });
  });

  it("sells no more than the wallet holds, and drops a sale of a token it no longer holds", async () => {
    const w = world();
    const inv = w.inventory();
    inv.record({ token: WETH, amount: 3n * 10n ** 18n, buyToken: USDC });
    await inv.step(false);
    expect(w.posted[0]!.order.sellAmount).toBe(2n * 10n ** 18n);
    w.balances.set(USDT, 0n);
    inv.record({ token: USDT, amount: 10n, buyToken: USDC });
    expect(await inv.step(false)).toEqual([]);
    expect(inv.pending().queued.some((q) => q.token === USDT)).toBe(false);
  });

  it("keeps dust and a sale whose network cost is too high waiting, without an order", async () => {
    const w = world();
    const inv = w.inventory({ ...settings, minSell: new Map([[WETH.toLowerCase(), 3n * 10n ** 18n]]) });
    inv.record({ token: WETH, amount: 10n ** 18n, buyToken: USDC });
    expect(await inv.step(false)).toEqual([]);
    expect(w.api.quotes).toBe(0);
    const costly = w.inventory();
    w.api.quoteFee = 10n ** 17n; // 10 % of the amount sold
    costly.record({ token: WETH, amount: 10n ** 18n, buyToken: USDC });
    expect(await costly.step(false)).toEqual([]);
    expect(w.posted).toHaveLength(0);
    expect(costly.pending().queued).toHaveLength(1);
  });

  it("reports a sale it could not place and retries it after the delay", async () => {
    const w = world();
    const inv = w.inventory();
    w.api.quoteError = new Error("CoW quote HTTP 400: NoLiquidity");
    inv.record({ token: WETH, amount: 10n ** 18n, buyToken: USDC });
    expect(await inv.step(false)).toEqual([{ kind: "failed", token: WETH, buyToken: USDC, message: "CoW quote HTTP 400: NoLiquidity" }]);
    w.api.quoteError = null;
    expect(await inv.step(false)).toEqual([]);
    w.clock.advance(60_001);
    expect((await inv.step(false)).map((e) => e.kind)).toEqual(["placed"]);
  });

  it("places nothing while halted but keeps following open orders", async () => {
    const w = world();
    const inv = w.inventory();
    inv.record({ token: WETH, amount: 10n ** 18n, buyToken: USDC });
    await inv.step(false);
    const [open] = inv.pending().open;
    inv.record({ token: USDT, amount: 10n ** 6n, buyToken: USDC });
    w.statuses.set(open!.orderId, "cancelled");
    const events = await inv.step(true);
    expect(events.map((e) => e.kind)).toEqual(["cancelled"]);
    expect(w.posted).toHaveLength(1);
    expect(inv.pending().queued.map((q) => q.token).sort()).toEqual([WETH, USDT].sort());
  });
});
