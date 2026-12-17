// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// ETH sell fills from the keeper's own stock. Sepolia's "WETH" is a plain test token with no deposit(), so a swap
// cannot wrap ETH and sell it through the pools. Instead the app sends ONE plain transaction: ETH to the keeper's
// address, its data an order (the tag, the route the app quoted, the token wanted and the least it accepts). Each pass
// the keeper reads new blocks for those orders, prices each one itself on its own quoter (the route must start at the
// test WETH and end at an allowed token), and pays the token from its wallet when the price meets the order's minimum;
// otherwise it refunds the ETH. The ETH received stays with the keeper (it pays its gas).
//
// Every order is written to the state file as "paying" BEFORE anything is sent, so a restart never pays one twice: an
// order still marked "paying" after a restart is left alone and reported, for an operator to settle by hand.

import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { type Address, type Hash, type Hex, decodeAbiParameters, encodeAbiParameters, parseAbi, getAddress } from "viem";

/** The first four bytes of an order's data: "avfl". */
export const ETH_FILL_TAG = "0x6176666c" as const;

const V4_PATH_KEYS = {
  type: "tuple[]",
  components: [
    { name: "intermediateCurrency", type: "address" },
    { name: "fee", type: "uint24" },
    { name: "tickSpacing", type: "int24" },
    { name: "hooks", type: "address" },
    { name: "hookData", type: "bytes" },
  ],
} as const;

const ORDER_PARAMS = [
  { name: "venue", type: "uint8" }, // 3: a v3 path, 4: v4 path keys
  { name: "v3Path", type: "bytes" },
  { name: "v4Path", ...V4_PATH_KEYS },
  { name: "tokenOut", type: "address" },
  { name: "minOut", type: "uint256" },
] as const;

export type V4PathKey = { intermediateCurrency: Address; fee: number; tickSpacing: number; hooks: Address; hookData: Hex };
export type EthFillOrder = { venue: 3 | 4; v3Path: Hex; v4Path: readonly V4PathKey[]; tokenOut: Address; minOut: bigint };

export function encodeEthFillOrder(order: EthFillOrder): Hex {
  const body = encodeAbiParameters(ORDER_PARAMS, [order.venue, order.v3Path, order.v4Path, order.tokenOut, order.minOut]);
  return `${ETH_FILL_TAG}${body.slice(2)}` as Hex;
}

export function decodeEthFillOrder(data: Hex): EthFillOrder | null {
  if (!data.toLowerCase().startsWith(ETH_FILL_TAG)) return null;
  try {
    const [venue, v3Path, v4Path, tokenOut, minOut] = decodeAbiParameters(ORDER_PARAMS, `0x${data.slice(10)}`);
    if (venue !== 3 && venue !== 4) return null;
    return { venue, v3Path, v4Path: v4Path as readonly V4PathKey[], tokenOut, minOut };
  } catch {
    return null;
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The route's first and last token: a v3 path is token (20 bytes), fee (3 bytes), token, …; v4 starts at WETH. */
export function routeEnds(order: EthFillOrder, weth: Address): { first: Address; last: Address } | null {
  if (order.venue === 3) {
    const hex = order.v3Path.slice(2);
    if (hex.length < 40 + 46 || (hex.length - 40) % 46 !== 0) return null;
    return { first: getAddress(`0x${hex.slice(0, 40)}`), last: getAddress(`0x${hex.slice(-40)}`) };
  }
  const last = order.v4Path.at(-1)?.intermediateCurrency;
  return last ? { first: weth, last } : null;
}

const QUOTER_V2_ABI = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);
const V4_QUOTER_ABI = [
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [{ name: "exactCurrency", type: "address" }, { name: "path", ...V4_PATH_KEYS }, { name: "exactAmount", type: "uint128" }],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }, { name: "gasEstimate", type: "uint256" }],
  },
] as const;
const ERC20_ABI = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address to, uint256 amount) returns (bool)"]);

export interface EthFillConfig {
  /** The test WETH the pools price ETH as. */
  readonly weth: Address;
  readonly v3Quoter: Address | null;
  readonly v4Quoter: Address | null;
  /** Tokens the keeper pays out; anything else is refunded. */
  readonly tokens: readonly Address[];
  /** Avana's fee, taken from the payout (basis points). */
  readonly feeBps: number;
  /** The largest order filled, in wei; a larger one is refunded. */
  readonly maxWei: bigint;
  readonly statePath: string;
}

/** What the fill needs of the chain: plain reads, a block with its transactions, and the keeper's own sends. */
export interface EthFillChain {
  getBlockNumber(): Promise<bigint>;
  getBlockTransactions(block: bigint): Promise<readonly { hash: Hash; from: Address; to: Address | null; value: bigint; input: Hex }[]>;
  receiptStatus(hash: Hash): Promise<"success" | "reverted">;
  read<T>(call: { address: Address; abi: unknown; functionName: string; args: readonly unknown[] }): Promise<T>;
  /** Simulates a quoter call (they revert-to-return or are nonpayable) and returns its result. */
  simulate<T>(call: { address: Address; abi: unknown; functionName: string; args: readonly unknown[] }): Promise<T>;
  /** Sends and waits for the receipt; throws on a revert. */
  transfer(token: Address, to: Address, amount: bigint): Promise<Hash>;
  sendEth(to: Address, value: bigint): Promise<Hash>;
}

export type EthFillEvent =
  | { kind: "paid"; order: Hash; to: Address; token: Address; amount: bigint; hash: Hash }
  | { kind: "refunded"; order: Hash; to: Address; value: bigint; reason: string; hash: Hash }
  | { kind: "stuck"; order: Hash; message: string };

type Entry = { status: "paying" | "done"; at: number };
type State = { lastBlock: string | null; orders: Record<string, Entry> };

/** Blocks read per pass, at most, so a long gap catches up over several passes. */
export const FILL_BLOCKS_PER_PASS = 20n;
/** Orders kept in the state file; older settled ones are dropped. */
const KEPT_ORDERS = 2_000;

export class EthFill {
  private state: State;

  constructor(
    private readonly chain: EthFillChain,
    private readonly keeper: Address,
    private readonly config: EthFillConfig,
    private readonly log: (message: string, fields?: Record<string, unknown>) => void = () => {},
  ) {
    this.state = this.load();
    for (const [order, entry] of Object.entries(this.state.orders))
      if (entry.status === "paying") this.log("ETH fill: order was being paid when the keeper stopped; settle it by hand", { order });
  }

  async step(halted: boolean): Promise<EthFillEvent[]> {
    if (halted) return [];
    const head = await this.chain.getBlockNumber();
    const from = this.state.lastBlock === null ? head : BigInt(this.state.lastBlock) + 1n;
    if (from > head) return [];
    const to = from + FILL_BLOCKS_PER_PASS - 1n < head ? from + FILL_BLOCKS_PER_PASS - 1n : head;
    const events: EthFillEvent[] = [];
    for (let block = from; block <= to; block++) {
      for (const tx of await this.chain.getBlockTransactions(block)) {
        if (!tx.to || !same(tx.to, this.keeper) || tx.value === 0n) continue;
        const order = decodeEthFillOrder(tx.input);
        if (!order || this.state.orders[tx.hash]) continue;
        if ((await this.chain.receiptStatus(tx.hash)) !== "success") continue;
        events.push(await this.fill(tx.hash, tx.from, tx.value, order));
      }
      this.state.lastBlock = block.toString();
      this.save();
    }
    return events;
  }

  /** The payout for `value` wei along the order's route, after the fee; null when the route cannot be priced. */
  async price(order: EthFillOrder, value: bigint): Promise<bigint | null> {
    try {
      let out: bigint;
      if (order.venue === 3) {
        if (!this.config.v3Quoter) return null;
        [out] = await this.chain.simulate<readonly [bigint]>({ address: this.config.v3Quoter, abi: QUOTER_V2_ABI, functionName: "quoteExactInput", args: [order.v3Path, value] });
      } else {
        if (!this.config.v4Quoter) return null;
        [out] = await this.chain.simulate<readonly [bigint]>({
          address: this.config.v4Quoter,
          abi: V4_QUOTER_ABI,
          functionName: "quoteExactInput",
          args: [{ exactCurrency: this.config.weth, path: order.v4Path, exactAmount: value }],
        });
      }
      return (out * BigInt(10_000 - this.config.feeBps)) / 10_000n;
    } catch {
      return null;
    }
  }

  private async fill(order: Hash, from: Address, value: bigint, o: EthFillOrder): Promise<EthFillEvent> {
    this.mark(order, "paying");
    try {
      const reason = await this.refusal(o, value);
      let event: EthFillEvent;
      if (typeof reason === "string") {
        event = { kind: "refunded", order, to: from, value, reason, hash: await this.chain.sendEth(from, value) };
      } else {
        event = { kind: "paid", order, to: from, token: o.tokenOut, amount: reason, hash: await this.chain.transfer(o.tokenOut, from, reason) };
      }
      this.mark(order, "done");
      this.log(`ETH fill ${event.kind}`, { ...event });
      return event;
    } catch (e) {
      // Left as "paying": never retried, so it can never be paid twice.
      const message = e instanceof Error ? e.message : String(e);
      this.log("ETH fill stuck: settle by hand", { order, message });
      return { kind: "stuck", order, message };
    }
  }

  /** Why the order is refunded, or the amount to pay. */
  private async refusal(o: EthFillOrder, value: bigint): Promise<string | bigint> {
    if (value > this.config.maxWei) return "over the largest fill";
    if (!this.config.tokens.some((t) => same(t, o.tokenOut))) return "token not offered";
    const ends = routeEnds(o, this.config.weth);
    if (!ends || !same(ends.first, this.config.weth) || !same(ends.last, o.tokenOut)) return "route does not run from WETH to the token";
    const pay = await this.price(o, value);
    if (pay === null || pay === 0n) return "no price";
    if (pay < o.minOut) return "price moved below the minimum";
    const stock = await this.chain.read<bigint>({ address: o.tokenOut, abi: ERC20_ABI, functionName: "balanceOf", args: [this.keeper] });
    if (stock < pay) return "out of stock";
    return pay;
  }

  private mark(order: Hash, status: Entry["status"]) {
    this.state.orders[order] = { status, at: Date.now() };
    const keys = Object.keys(this.state.orders);
    if (keys.length > KEPT_ORDERS) {
      for (const k of keys.slice(0, keys.length - KEPT_ORDERS)) if (this.state.orders[k]?.status === "done") delete this.state.orders[k];
    }
    this.save();
  }

  private load(): State {
    try {
      const raw = JSON.parse(readFileSync(this.config.statePath, "utf8")) as State;
      return { lastBlock: raw.lastBlock ?? null, orders: raw.orders ?? {} };
    } catch {
      return { lastBlock: null, orders: {} };
    }
  }

  private save() {
    const tmp = `${this.config.statePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state));
    renameSync(tmp, this.config.statePath);
  }
}

export const ETH_FILL_ERC20_ABI = ERC20_ABI;
