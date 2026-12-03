// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The bot's inventory sales. A direct liquidation pays the bot both pool tokens; once it is confirmed, the bot sells
// each one that is not the debt asset back to the debt asset through a CoW Protocol order, so its balance refills and
// the next liquidations can take the direct path. A sale is not time-critical, and a CoW batch auction settles it
// without exposing it to MEV. The liquidation itself never goes through CoW.
//
// Each sale: the VaultRelayer's allowance (one approval of the token, once), a quote from the order book for the seized
// amount (the bot's balance if lower), a sell order of the quote's whole amount at its price less
// `LIQUIDATION_BOT_COW_SLIPPAGE_BPS`, signed EIP-712 by the bot's keystore, with appCode `avana-keeper` and no partner
// fee. One order per token pair is open at a time; the bot follows it until CoW reports it filled, expired or
// cancelled, and puts an expired or cancelled sale back in the queue. A sale below `LIQUIDATION_BOT_COW_MIN_SELL` for its
// token, or whose network cost is above `LIQUIDATION_BOT_COW_MAX_FEE_BPS` of it, waits for more of the token. A sale that
// could not be placed is retried after `retryMs`. Nothing is placed while the runner is halted.

import { type Address, type Hex, type LocalAccount, getAddress, keccak256, maxUint256, toBytes } from "viem";
import { erc20Abi } from "./abis.ts";
import type { Chain } from "./chain.ts";

export const COW_APP_CODE = "avana-keeper";
/** CoW Protocol's GPv2Settlement and GPv2VaultRelayer, at the same address on every chain CoW trades on. */
export const COW_SETTLEMENT: Address = "0x9008D19f58AAbD9eD0D60971565AA8510560ab41";
export const COW_VAULT_RELAYER: Address = "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110";
/** The order book's network name per chain id; another chain needs `LIQUIDATION_BOT_COW_API_URL`. */
export const COW_API_NETWORKS: Readonly<Record<number, string>> = {
  1: "mainnet",
  56: "bnb",
  100: "xdai",
  137: "polygon",
  8453: "base",
  42161: "arbitrum_one",
  43114: "avalanche",
  11155111: "sepolia",
};

/** The order book's base URL for a chain, or null where CoW does not trade (a local chain). */
export function cowApiUrl(chainId: number, override?: string): string | null {
  if (override) return override.replace(/\/+$/, "");
  const network = COW_API_NETWORKS[chainId];
  return network ? `https://api.cow.fi/${network}` : null;
}

export interface CowSettings {
  /** The order book, e.g. https://api.cow.fi/base. */
  readonly apiUrl: string;
  /** Share of the quoted output the order may give up, in basis points. */
  readonly slippageBps: number;
  /** Most network cost a sale may carry, as a share of the amount sold, in basis points. */
  readonly maxFeeBps: number;
  /** Seconds an order stays valid. */
  readonly validitySeconds: number;
  /** Least amount sold per token (lower-case address); a token not listed has no floor but the fee check. */
  readonly minSell: ReadonlyMap<string, bigint>;
  /** Milliseconds before a sale that could not be placed, or waited as dust, is tried again. */
  readonly retryMs: number;
}

/** Pool tokens a confirmed direct liquidation paid the bot, to sell for its debt asset. */
export interface InventorySale {
  readonly token: Address;
  readonly amount: bigint;
  readonly buyToken: Address;
}

export type InventoryEvent =
  | { readonly kind: "placed"; readonly token: Address; readonly buyToken: Address; readonly orderId: string; readonly sellAmount: bigint; readonly buyAmount: bigint }
  | { readonly kind: "filled"; readonly token: Address; readonly buyToken: Address; readonly orderId: string; readonly executedBuyAmount: bigint }
  | { readonly kind: "expired" | "cancelled"; readonly token: Address; readonly buyToken: Address; readonly orderId: string }
  | { readonly kind: "failed"; readonly token: Address; readonly buyToken: Address; readonly message: string };

/** What `step` needs of the inventory: the runner calls it once per pass, the LiquidationBot records each sale. */
export interface Inventory {
  record(sale: InventorySale): void;
  step(halted: boolean): Promise<InventoryEvent[]>;
}

export interface CowQuote {
  readonly sellAmount: bigint;
  readonly buyAmount: bigint;
  readonly feeAmount: bigint;
  readonly id: number | null;
}

export interface CowOrder {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly receiver: Address;
  readonly sellAmount: bigint;
  readonly buyAmount: bigint;
  readonly validTo: number;
  readonly appData: Hex;
  readonly feeAmount: bigint;
  readonly kind: "sell";
  readonly partiallyFillable: false;
  readonly sellTokenBalance: "erc20";
  readonly buyTokenBalance: "erc20";
}

/** The order book calls the inventory makes. */
export interface CowApi {
  quote(p: { sellToken: Address; buyToken: Address; from: Address; amount: bigint; appData: string; appDataHash: Hex; validTo: number }): Promise<CowQuote>;
  post(order: CowOrder, p: { appData: string; signature: Hex; from: Address; quoteId: number | null }): Promise<string>;
  status(orderId: string): Promise<{ readonly status: string; readonly executedBuyAmount: bigint }>;
}

/** The appData every keeper order carries: the app code, no partner fee, no hooks. */
export const COW_APP_DATA = JSON.stringify({ appCode: COW_APP_CODE, metadata: {}, version: "1.3.0" });

/** The GPv2 order's EIP-712 type. */
export const COW_ORDER_TYPES = {
  Order: [
    { name: "sellToken", type: "address" },
    { name: "buyToken", type: "address" },
    { name: "receiver", type: "address" },
    { name: "sellAmount", type: "uint256" },
    { name: "buyAmount", type: "uint256" },
    { name: "validTo", type: "uint32" },
    { name: "appData", type: "bytes32" },
    { name: "feeAmount", type: "uint256" },
    { name: "kind", type: "string" },
    { name: "partiallyFillable", type: "bool" },
    { name: "sellTokenBalance", type: "string" },
    { name: "buyTokenBalance", type: "string" },
  ],
} as const;

/** The CoW order book over HTTP (`/api/v1/quote`, `/api/v1/orders`). */
export function cowApi(baseUrl: string, doFetch: typeof fetch = fetch): CowApi {
  const call = async (path: string, init?: { method: string; body: unknown }) => {
    const res = await doFetch(`${baseUrl}/api/v1${path}`, {
      method: init?.method ?? "GET",
      headers: { "content-type": "application/json" },
      ...(init ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`CoW ${path.split("/")[1]} HTTP ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as unknown;
  };
  return {
    async quote(p) {
      const r = (await call("/quote", {
        method: "POST",
        body: {
          sellToken: p.sellToken, buyToken: p.buyToken, from: p.from, receiver: p.from, kind: "sell",
          sellAmountBeforeFee: p.amount.toString(), appData: p.appData, appDataHash: p.appDataHash, validTo: p.validTo,
          partiallyFillable: false, sellTokenBalance: "erc20", buyTokenBalance: "erc20", signingScheme: "eip712", priceQuality: "optimal",
        },
      })) as { quote: { sellAmount: string; buyAmount: string; feeAmount: string }; id?: number | null };
      return { sellAmount: BigInt(r.quote.sellAmount), buyAmount: BigInt(r.quote.buyAmount), feeAmount: BigInt(r.quote.feeAmount), id: r.id ?? null };
    },
    async post(order, p) {
      return (await call("/orders", {
        method: "POST",
        body: {
          ...order, sellAmount: order.sellAmount.toString(), buyAmount: order.buyAmount.toString(), feeAmount: order.feeAmount.toString(),
          appData: p.appData, appDataHash: order.appData, signingScheme: "eip712", signature: p.signature, from: p.from, quoteId: p.quoteId,
        },
      })) as string;
    },
    async status(orderId) {
      const r = (await call(`/orders/${orderId}`)) as { status: string; executedBuyAmount?: string };
      return { status: r.status, executedBuyAmount: BigInt(r.executedBuyAmount ?? "0") };
    },
  };
}

type Queued = InventorySale & { notBefore: number };
type Open = { orderId: string; sale: InventorySale; sellAmount: bigint };

const keyOf = (s: InventorySale) => `${s.token.toLowerCase()}>${s.buyToken.toLowerCase()}`;
const min = (a: bigint, b: bigint) => (a < b ? a : b);

export class CowInventory implements Inventory {
  private readonly queue = new Map<string, Queued>();
  private readonly open = new Map<string, Open>();

  constructor(
    private readonly settings: CowSettings,
    private readonly chainId: number,
    private readonly chain: Pick<Chain, "read" | "send">,
    private readonly signer: Pick<LocalAccount, "address" | "signTypedData">,
    private readonly api: CowApi = cowApi(settings.apiUrl),
    private readonly log: (message: string, fields?: Record<string, unknown>) => void = () => {},
    private readonly clock: () => number = Date.now,
  ) {}

  /** Adds a confirmed liquidation's pool token to the queue; a token that is the debt asset is already inventory. */
  record(sale: InventorySale): void {
    if (sale.amount <= 0n || sale.token.toLowerCase() === sale.buyToken.toLowerCase()) return;
    const key = keyOf(sale);
    const known = this.queue.get(key);
    this.queue.set(key, { token: getAddress(sale.token), buyToken: getAddress(sale.buyToken), amount: (known?.amount ?? 0n) + sale.amount, notBefore: 0 });
  }

  /** What is queued and open, for tests and the log. */
  pending(): { queued: InventorySale[]; open: { orderId: string; sale: InventorySale }[] } {
    return {
      queued: [...this.queue.values()].map(({ token, amount, buyToken }) => ({ token, amount, buyToken })),
      open: [...this.open.values()].map(({ orderId, sale }) => ({ orderId, sale })),
    };
  }

  async step(halted: boolean): Promise<InventoryEvent[]> {
    const events: InventoryEvent[] = [];
    for (const [key, o] of [...this.open]) {
      let state: { status: string; executedBuyAmount: bigint };
      try {
        state = await this.api.status(o.orderId);
      } catch (e) {
        this.log("CoW order status unavailable", { orderId: o.orderId, message: e instanceof Error ? e.message : String(e) });
        continue;
      }
      const base = { token: o.sale.token, buyToken: o.sale.buyToken, orderId: o.orderId };
      if (state.status === "fulfilled") {
        this.open.delete(key);
        events.push({ kind: "filled", ...base, executedBuyAmount: state.executedBuyAmount });
      } else if (state.status === "expired" || state.status === "cancelled") {
        this.open.delete(key);
        this.record(o.sale);
        events.push({ kind: state.status, ...base });
      }
    }
    if (halted) return events;
    const now = this.clock();
    for (const [key, q] of [...this.queue]) {
      if (this.open.has(key) || q.notBefore > now) continue;
      try {
        const event = await this.place(key, q);
        if (event) events.push(event);
      } catch (e) {
        q.notBefore = now + this.settings.retryMs;
        events.push({ kind: "failed", token: q.token, buyToken: q.buyToken, message: e instanceof Error ? e.message : String(e) });
      }
    }
    return events;
  }

  private async place(key: string, q: Queued): Promise<InventoryEvent | null> {
    const owner = this.signer.address;
    const balance = await this.chain.read<bigint>({ address: q.token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
    const amount = min(q.amount, balance);
    if (amount === 0n) {
      this.queue.delete(key);
      return null;
    }
    const floor = this.settings.minSell.get(q.token.toLowerCase()) ?? 1n;
    if (amount < floor) return this.wait(q, "below LIQUIDATION_BOT_COW_MIN_SELL", amount);
    const allowance = await this.chain.read<bigint>({ address: q.token, abi: erc20Abi, functionName: "allowance", args: [owner, COW_VAULT_RELAYER] });
    if (allowance < amount) {
      await this.chain.send({ address: q.token, abi: erc20Abi, functionName: "approve", args: [COW_VAULT_RELAYER, maxUint256], account: owner });
    }
    const appDataHash = keccak256(toBytes(COW_APP_DATA));
    const validTo = Math.floor(this.clock() / 1000) + this.settings.validitySeconds;
    const quote = await this.api.quote({ sellToken: q.token, buyToken: q.buyToken, from: owner, amount, appData: COW_APP_DATA, appDataHash, validTo });
    const total = quote.sellAmount + quote.feeAmount;
    if (quote.feeAmount * 10_000n > total * BigInt(this.settings.maxFeeBps)) return this.wait(q, "network cost above LIQUIDATION_BOT_COW_MAX_FEE_BPS", amount);
    const order: CowOrder = {
      sellToken: q.token,
      buyToken: q.buyToken,
      receiver: owner,
      sellAmount: total,
      buyAmount: (quote.buyAmount * BigInt(10_000 - this.settings.slippageBps)) / 10_000n,
      validTo,
      appData: appDataHash,
      feeAmount: 0n,
      kind: "sell",
      partiallyFillable: false,
      sellTokenBalance: "erc20",
      buyTokenBalance: "erc20",
    };
    const signature = await this.signer.signTypedData({
      domain: { name: "Gnosis Protocol", version: "v2", chainId: this.chainId, verifyingContract: COW_SETTLEMENT },
      types: COW_ORDER_TYPES,
      primaryType: "Order",
      message: order,
    });
    const orderId = await this.api.post(order, { appData: COW_APP_DATA, signature, from: owner, quoteId: quote.id });
    const sale = { token: q.token, buyToken: q.buyToken, amount: total };
    this.open.set(key, { orderId, sale, sellAmount: total });
    if (q.amount > total) this.queue.set(key, { ...q, amount: q.amount - total, notBefore: this.clock() + this.settings.retryMs });
    else this.queue.delete(key);
    return { kind: "placed", token: q.token, buyToken: q.buyToken, orderId, sellAmount: total, buyAmount: order.buyAmount };
  }

  private wait(q: Queued, reason: string, amount: bigint): null {
    q.notBefore = this.clock() + this.settings.retryMs;
    this.log("CoW sale waits for more of the token", { token: q.token, buyToken: q.buyToken, amount, reason });
    return null;
  }
}
