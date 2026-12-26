// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { describe, expect, it } from "vitest";
import { type Address, type Hash, maxUint256 } from "viem";
import type { Chain, ReadCall, WriteCall } from "../src/chain.ts";
import { type Config, loadConfig } from "../src/config.ts";
import type { InventorySale } from "../src/cow.ts";
import { ONE, decide } from "../src/decide.ts";
import { AccountSet } from "../src/discovery.ts";
import { LiquidationBot, PENDING_BLOCKS } from "../src/pass.ts";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const ADAPTER = addr(0xa0);
const MODULE = addr(0xa1);
const RISK = addr(0xa2);
const VAULT = addr(0xa3);
const SPOKE = addr(0xa4);
const FLASH = addr(0xa5);
const ROUTER = addr(0xa6);
const USDC = addr(0xc0);
const WETH = addr(0xc1);
const BOT = addr(0xb0);
const SICK = addr(0x51);
const WELL = addr(0x52);

/** A node stand-in: two accounts in market 1, one below health factor 1. */
class FakeChain implements Chain {
  balance = 0n;
  allowance = 0n;
  flashBorrower = false;
  simulated: WriteCall[] = [];
  sent: WriteCall[] = [];
  logs = [
    { block: 5n, account: SICK, marketId: 1n },
    { block: 25_000n, account: WELL, marketId: 1n },
  ];

  async getBlockNumber() {
    return 30_000n;
  }
  async getAccountCreatedLogs(_: Address, from: bigint, to: bigint) {
    return this.logs.filter((l) => l.block >= from && l.block <= to);
  }
  async read<T>(c: ReadCall): Promise<T> {
    const r = (v: unknown) => v as T;
    switch (c.functionName) {
      case "RISK_MODULE":
        return r(RISK);
      case "LP_VAULT":
        return r(VAULT);
      case "getMarket":
        return r(c.address === RISK ? { spoke: SPOKE } : { token0: WETH, token1: USDC });
      case "getUserAccountData":
        return r({ healthFactor: c.args![0] === SICK ? ONE - 10n ** 16n : 2n * ONE });
      case "getUserTotalDebt":
        return r(c.args![0] === 2n ? 6500n * 10n ** 6n : 10n);
      case "getReserve":
        return r({ underlying: USDC, decimals: 6 });
      case "ORACLE":
        return r(addr(0xf0));
      case "getReservePrice":
        return r(100_000_000n);
      case "balanceOf":
        return r(this.balance);
      case "allowance":
        return r(this.allowance);
      case "isFlashBorrower":
        return r(this.flashBorrower);
    }
    throw new Error(`unexpected read ${c.functionName}`);
  }
  async simulate<T>(c: WriteCall): Promise<T> {
    this.simulated.push(c);
    // A direct liquidation pays 1.1 WETH (token0) and 3,400 USDC (token1, the debt asset).
    return (c.functionName === "flashLiquidate" ? 200n * 10n ** 6n : { debtRepaid: 6500n * 10n ** 6n, amount0: 11n * 10n ** 17n, amount1: 3_400n * 10n ** 6n }) as T;
  }
  async send(c: WriteCall) {
    this.sent.push(c);
    return `0x${"11".repeat(32)}` as const;
  }
}

function config(flash: boolean): Config {
  return loadConfig({
    LIQUIDATION_BOT_RPC_URL: "http://127.0.0.1:8545",
    LIQUIDATION_BOT_CHAIN_ID: "31337",
    LIQUIDATION_BOT_ADAPTER: ADAPTER,
    LIQUIDATION_BOT_LIQUIDATION_MODULE: MODULE,
    LIQUIDATION_BOT_DEBT_RESERVES: "1,2",
    LIQUIDATION_BOT_KEYSTORE: "/unused",
    ...(flash
      ? { LIQUIDATION_BOT_FLASH_LIQUIDATOR: FLASH, LIQUIDATION_BOT_UNIVERSAL_ROUTER: ROUTER, LIQUIDATION_BOT_V4_EXACT_INPUT: "periphery-1.0", LIQUIDATION_BOT_SWAP_ROUTES: `${WETH}>v3:500>${USDC}` }
      : {}),
  });
}

describe("discovery", () => {
  it("reads AccountCreated in ranges and keeps what it saw", async () => {
    const chain = new FakeChain();
    const set = new AccountSet(chain, ADAPTER, 0n, 10_000n);
    expect((await set.refresh()).map((a) => a.account)).toEqual([SICK, WELL]);
    chain.logs = [];
    expect(await set.refresh()).toHaveLength(2);
  });

  it("reads several adapters in one query and at most once per interval", async () => {
    const chain = new FakeChain();
    const OTHER = "0x00000000000000000000000000000000000000ad" as Address;
    let queries = 0;
    chain.getAccountCreatedLogs = async (adapters: Address | readonly Address[], from: bigint, to: bigint) => {
      queries++;
      expect(adapters).toEqual([ADAPTER, OTHER]);
      return chain.logs.filter((l) => l.block >= from && l.block <= to).map((l) => ({ ...l, adapter: l.account === SICK ? ADAPTER : OTHER }));
    };
    let heads = 0;
    chain.getBlockNumber = async () => (heads++, 30_000n);
    let now = 0;
    const set = new AccountSet(chain, [ADAPTER, OTHER], 0n, 10_000n, 60_000, () => now);
    expect((await set.refreshFor(ADAPTER)).map((a) => a.account)).toEqual([SICK]);
    expect((await set.refreshFor(OTHER)).map((a) => a.account)).toEqual([WELL]);
    expect(heads).toBe(1);
    now = 59_000;
    await set.refreshFor(ADAPTER);
    expect(heads).toBe(1);
    now = 61_000;
    await set.refreshFor(ADAPTER);
    expect(heads).toBe(2);
    expect(queries).toBe(4);
  });
});

describe("liquidation pass", () => {
  const accounts = [
    { account: SICK, marketId: 1n },
    { account: WELL, marketId: 1n },
  ];

  it("liquidates only the unhealthy account, with its own funds, approving the module first", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    const outcomes = await new LiquidationBot(chain, config(false), BOT).pass(accounts);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.decision).toEqual({ kind: "direct", debtToCover: 6500n * 10n ** 6n });
    expect(chain.sent.map((c) => c.functionName)).toEqual(["approve", "liquidate"]);
    const [p] = chain.sent[1]!.args as [{ debtReserveId: bigint; account: Address; receiver: Address }];
    expect(p).toMatchObject({ debtReserveId: 2n, account: SICK, receiver: BOT });
    expect(chain.simulated).toHaveLength(1);
  });

  it("takes a premium-free flash loan and sets the profit floor from the simulation", async () => {
    const chain = new FakeChain();
    chain.flashBorrower = true;
    chain.balance = 10_000n * 10n ** 6n;
    const outcomes = await new LiquidationBot(chain, config(true), BOT).pass(accounts);
    expect(outcomes[0]!.decision.kind).toBe("flash");
    expect(chain.sent).toHaveLength(1);
    const [req] = chain.sent[0]!.args as [{ flashAmount: bigint; minProfit: bigint; swaps: { tokenIn: Address; target: Address; amountInOffset: bigint }[] }];
    expect(req.flashAmount).toBe(6500n * 10n ** 6n);
    expect(req.minProfit).toBe(199n * 10n ** 6n);
    expect(req.swaps.map((s) => [s.tokenIn.toLowerCase(), s.target.toLowerCase()])).toEqual([[WETH, ROUTER]]);
    expect(req.swaps[0]!.amountInOffset > 4n).toBe(true);
  });

  it("alerts when it has no funds and no flash path", async () => {
    const chain = new FakeChain();
    const lines: string[] = [];
    const outcomes = await new LiquidationBot(chain, config(false), BOT, (m) => lines.push(m)).pass(accounts);
    expect(outcomes[0]!.decision.kind).toBe("unfunded");
    expect(chain.sent).toHaveLength(0);
    expect(lines.some((l) => l.startsWith("ALERT"))).toBe(true);
  });

  it("ranks different decimals by oracle value and falls back to a funded reserve", async () => {
    const chain = new FakeChain();
    chain.allowance = 10n ** 30n;
    const originalRead = chain.read.bind(chain);
    chain.read = async <T>(call: ReadCall): Promise<T> => {
      const weth = call.args?.[0] === 1n;
      if (call.functionName === "getUserTotalDebt" && weth) return 1n * 10n ** 18n as T;
      if (call.functionName === "getReserve" && weth) return { underlying: WETH, decimals: 18 } as T;
      if (call.functionName === "getReservePrice" && weth) return 3_000n * 10n ** 8n as T;
      if (call.functionName === "balanceOf") return (call.address === WETH ? 1n * 10n ** 18n : chain.balance) as T;
      return originalRead<T>(call);
    };
    const bot = new LiquidationBot(chain, config(false), BOT);
    chain.balance = 10_000n * 10n ** 6n;
    await bot.pass(accounts);
    chain.balance = 0n;
    await bot.pass(accounts);
    expect(chain.sent.map((call) => (call.args![0] as { debtReserveId: bigint }).debtReserveId)).toEqual([2n, 1n]);
  });

  it("checks other accounts while a prior transaction is pending and avoids duplicate submission", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    chain.allowance = 10n ** 30n;
    let pending = true;
    const originalRead = chain.read.bind(chain);
    let secondAtRisk = false;
    chain.read = async <T>(call: ReadCall): Promise<T> => {
      if (secondAtRisk && call.functionName === "getUserAccountData" && call.args![0] === WELL) {
        return { healthFactor: ONE / 2n } as T;
      }
      return originalRead<T>(call);
    };
    const bot = new LiquidationBot(Object.assign(chain, {
      submit: chain.send.bind(chain),
      receipt: async () => pending ? "pending" as const : "success" as const,
    }), config(false), BOT);
    await bot.pass(accounts);
    secondAtRisk = true;
    await bot.pass(accounts);
    expect(chain.sent.map((call) => (call.args![0] as { account: Address }).account)).toEqual([SICK, WELL]);
    pending = false;
    expect((await bot.pass(accounts)).every((outcome) => outcome.decision.kind === "direct" && outcome.hash)).toBe(true);
    expect(chain.sent).toHaveLength(2);
  });

  it("approves once without limit, so debt that grew between passes is still liquidated the next pass", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    let debt = 6500n * 10n ** 6n;
    const originalRead = chain.read.bind(chain);
    chain.read = async <T>(call: ReadCall): Promise<T> => (call.functionName === "getUserTotalDebt" && call.args![0] === 2n ? debt as T : originalRead<T>(call));
    const receipts = new Map<Hash, "pending" | "success">();
    let n = 0;
    const submit = async (c: WriteCall) => {
      chain.sent.push(c);
      if (c.functionName === "approve") chain.allowance = c.args![1] as bigint;
      const hash = `0x${(++n).toString(16).padStart(64, "0")}` as Hash;
      receipts.set(hash, "success");
      return hash;
    };
    const bot = new LiquidationBot(Object.assign(chain, { submit, receipt: async (h: Hash) => receipts.get(h) ?? "pending" }), config(false), BOT);
    await bot.pass(accounts);
    expect(chain.sent.map((c) => c.functionName)).toEqual(["approve"]);
    expect(chain.sent[0]!.args![1]).toBe(maxUint256);
    debt += 1_000n;
    await bot.pass(accounts);
    expect(chain.sent.map((c) => c.functionName)).toEqual(["approve", "liquidate"]);
    expect((chain.sent[1]!.args![0] as { debtToCover: bigint }).debtToCover).toBe(debt);
  });

  it("sets a token's leftover allowance to 0 first when it refuses to change it", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    chain.allowance = 100n;
    const originalSimulate = chain.simulate.bind(chain);
    chain.simulate = async <T>(c: WriteCall): Promise<T> => {
      if (c.functionName === "approve" && chain.allowance !== 0n) throw new Error("approve from non-zero");
      return originalSimulate<T>(c);
    };
    const originalSend = chain.send.bind(chain);
    chain.send = async (c: WriteCall) => {
      if (c.functionName === "approve") chain.allowance = c.args![1] as bigint;
      return originalSend(c);
    };
    await new LiquidationBot(chain, config(false), BOT).pass(accounts);
    expect(chain.sent.map((c) => [c.functionName, c.args![1]])).toEqual([["approve", 0n], ["approve", maxUint256], ["liquidate", undefined]]);
  });

  it("replaces a liquidation with no receipt after the pending window, and cancels it once nothing is to be sent", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    chain.allowance = 10n ** 30n;
    let head = 100n;
    chain.getBlockNumber = async () => head;
    let healthy = false;
    const originalRead = chain.read.bind(chain);
    chain.read = async <T>(call: ReadCall): Promise<T> => (healthy && call.functionName === "getUserAccountData" ? { healthFactor: 2n * ONE } as T : originalRead<T>(call));
    const submits: (Hash | undefined)[] = [];
    const cancels: Hash[] = [];
    let n = 0;
    const lines: string[] = [];
    const bot = new LiquidationBot(Object.assign(chain, {
      submit: async (_: WriteCall, replaces?: Hash) => (submits.push(replaces), `0x${(++n).toString(16).padStart(64, "0")}` as Hash),
      receipt: async () => "pending" as const,
      cancel: async (h: Hash) => (cancels.push(h), `0x${"ee".repeat(32)}` as Hash),
    }), config(false), BOT, (m) => lines.push(m));
    await bot.pass(accounts);
    head += PENDING_BLOCKS - 1n;
    expect((await bot.pass(accounts))[0]!.decision.kind).toBe("pending");
    expect(submits).toHaveLength(1);
    head += 1n;
    await bot.pass(accounts);
    expect(submits).toEqual([undefined, `0x${"1".padStart(64, "0")}`]);
    expect(lines.some((l) => l.startsWith("ALERT"))).toBe(true);
    head += PENDING_BLOCKS;
    healthy = true;
    await bot.pass(accounts);
    expect(cancels).toEqual([`0x${"2".padStart(64, "0")}`]);
    expect(submits).toHaveLength(2);
  });

  it("decides again at once when another transaction took the pending one's nonce", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    chain.allowance = 10n ** 30n;
    const submits: (Hash | undefined)[] = [];
    let n = 0;
    let used = false;
    const bot = new LiquidationBot(Object.assign(chain, {
      submit: async (_: WriteCall, replaces?: Hash) => (submits.push(replaces), `0x${(++n).toString(16).padStart(64, "0")}` as Hash),
      receipt: async () => "pending" as const,
      nonceUsed: async () => used,
    }), config(false), BOT);
    await bot.pass(accounts);
    await bot.pass(accounts);
    expect(submits).toHaveLength(1);
    used = true;
    await bot.pass(accounts);
    expect(submits).toEqual([undefined, undefined]);
  });

  it("records a failed account and goes on", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    chain.allowance = 10n ** 30n;
    chain.simulate = async () => {
      throw new Error("HealthyAccount");
    };
    const outcomes = await new LiquidationBot(chain, config(false), BOT).pass(accounts);
    expect(outcomes[0]!.decision).toEqual({ kind: "error", message: "HealthyAccount" });
    expect(chain.sent).toHaveLength(0);
  });
});

describe("inventory after a direct liquidation", () => {
  const accounts = [{ account: SICK, marketId: 1n }];
  const inventory = () => {
    const sales: InventorySale[] = [];
    return { sales, record: (s: InventorySale) => void sales.push(s) };
  };

  it("hands the seized pool token that is not the debt asset to the inventory once the liquidation is sent", async () => {
    const chain = new FakeChain();
    chain.balance = 10_000n * 10n ** 6n;
    chain.allowance = 10n ** 30n;
    const inv = inventory();
    await new LiquidationBot(chain, config(false), BOT, () => {}, inv).pass(accounts);
    expect(inv.sales).toEqual([{ token: WETH, amount: 11n * 10n ** 17n, buyToken: USDC }]);
  });

  it("waits for the receipt before selling, and sells nothing of a reverted liquidation", async () => {
    for (const final of ["success", "reverted"] as const) {
      const chain = new FakeChain();
      chain.balance = 10_000n * 10n ** 6n;
      chain.allowance = 10n ** 30n;
      let status: "pending" | "success" | "reverted" = "pending";
      const inv = inventory();
      const bot = new LiquidationBot(Object.assign(chain, { submit: chain.send.bind(chain), receipt: async () => status }), config(false), BOT, () => {}, inv);
      await bot.pass(accounts);
      expect(inv.sales).toEqual([]);
      status = final;
      await bot.pass(accounts);
      expect(inv.sales.length).toBe(final === "success" ? 1 : 0);
    }
  });

  it("sells nothing after a flash liquidation, which sells inside the transaction", async () => {
    const chain = new FakeChain();
    chain.flashBorrower = true;
    const inv = inventory();
    await new LiquidationBot(chain, config(true), BOT, () => {}, inv).pass(accounts);
    expect(chain.sent.map((c) => c.functionName)).toEqual(["flashLiquidate"]);
    expect(inv.sales).toEqual([]);
  });

  it("refills the balance so a later liquidation takes the direct path", () => {
    // The decision itself: with the debt asset back in the wallet and no premium-free loan, the bot pays directly.
    expect(decide({ healthFactor: ONE - 1n, debt: 100n, balance: 100n, flash: true, flashBorrower: false })).toEqual({ kind: "direct", debtToCover: 100n });
    expect(decide({ healthFactor: ONE - 1n, debt: 100n, balance: 0n, flash: true, flashBorrower: false })).toEqual({ kind: "flash", flashAmount: 100n });
  });
});
