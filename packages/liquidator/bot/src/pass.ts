// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One pass over the known accounts: read each health factor, and liquidate every account below 1 through the
// LiquidationModule, with the bot's own funds or through the FlashLiquidator. Every send is simulated first. A
// confirmed direct liquidation's pool tokens go to the inventory, which sells them back to the debt asset (cow.ts).

import { type Address, type Hash, type Hex, maxUint256 } from "viem";
import { aaveOracleAbi, erc20Abi, flashLiquidatorAbi, liquidationModuleAbi, lpVaultAbi, riskModuleAbi, spokeAbi, v4IntegrationAbi } from "./abis.ts";
import type { Chain, WriteCall } from "./chain.ts";
import type { Config } from "./config.ts";
import type { Inventory, InventorySale } from "./cow.ts";
import { type Decision, ONE, decide, minProfit } from "./decide.ts";
import type { Account } from "./discovery.ts";
import { type PoolKey, RouteFinder } from "./routes.ts";
import { type Route, buildSwaps } from "./swaps.ts";
import { HEALTH_READS_PER_CALL } from "./viemChain.ts";

export interface Outcome {
  readonly account: Address;
  readonly marketId: bigint;
  readonly decision: Decision | { readonly kind: "error"; readonly message: string } | { readonly kind: "pending" };
  readonly hash?: Hash;
}

export type Log = (message: string, fields?: Record<string, unknown>) => void;

interface Market {
  readonly spoke: Address;
  readonly token0: Address;
  readonly token1: Address;
  /** The market's pool id (a v3 pool address left-padded, or a v4 PoolId). */
  readonly pool: Hex;
  readonly lpVault: Address;
}

type Candidate = { reserveId: bigint; debt: bigint; asset: Address; value: bigint; balance: bigint };
type ExecutableDecision = Extract<Decision, { kind: "direct" | "flash" }>;
type Prepared = { call: WriteCall; approval: boolean; sales?: readonly InventorySale[] };
type Pending = { hash: Hash; approval: boolean; decision: ExecutableDecision; sentAt: bigint; sales?: readonly InventorySale[] };
/** A receipt check's answer: the outcome to report, or the account to decide again (replacing a stuck transaction). */
type Reconciled = { outcome: Outcome } | { replaces?: Hash } | undefined;
/** A sent transaction with no receipt after this many blocks is replaced, or cancelled when nothing is to be sent. */
export const PENDING_BLOCKS = 25n;
// Health reads of one batch go out together, as one Multicall3 call where the chain has it (viemChain). The batch is
// what one such call holds (HEALTH_READS_PER_CALL): at 512, every batch went out as two requests, 455 reads and 57.
const HEALTH_READ_BATCH = HEALTH_READS_PER_CALL;

export class LiquidationBot {
  private contracts?: Promise<readonly [Address, Address]>;
  private readonly markets = new Map<bigint, Promise<Market>>();
  private readonly pending = new Map<Address, Pending>();
  private readonly poolKeys = new Map<bigint, Promise<PoolKey | null>>();
  private readonly routes: RouteFinder;

  constructor(
    private readonly chain: Chain,
    private readonly config: Config,
    private readonly operator: Address,
    private readonly log: Log = () => {},
    /** Takes a confirmed direct liquidation's pool tokens for sale; without it they stay in the wallet. */
    private readonly inventory?: Pick<Inventory, "record">,
  ) {
    this.routes = new RouteFinder(chain, config.swapRoutes, config.v4Quoter);
  }

  async pass(accounts: readonly Account[]): Promise<Outcome[]> {
    const out: Outcome[] = [];
    // The head is read once a pass, and only when a transaction is followed or sent.
    let head: Promise<bigint> | undefined;
    const headOf = () => (head ??= this.chain.getBlockNumber());
    for (let offset = 0; offset < accounts.length; offset += HEALTH_READ_BATCH) {
      const batch = accounts.slice(offset, offset + HEALTH_READ_BATCH);
      const receiptChecks = Promise.allSettled(batch.map((a) => this.reconcile(a, headOf)));
      const healthChecks = Promise.allSettled(batch.map(async (a) => {
        const market = await this.market(a.marketId);
        const { healthFactor } = await this.chain.read<{ healthFactor: bigint }>({ address: market.spoke, abi: spokeAbi, functionName: "getUserAccountData", args: [a.account] });
        return { a, market, healthFactor };
      }));
      const [receipts, reads] = await Promise.all([receiptChecks, healthChecks]);
      for (const [i, read] of reads.entries()) {
        const a = batch[i]!;
        try {
          const receipt = receipts[i]!;
          if (receipt.status === "rejected") throw receipt.reason;
          if (receipt.value && "outcome" in receipt.value) {
            out.push(receipt.value.outcome);
            continue;
          }
          const replaces = receipt.value?.replaces;
          try {
            if (read.status === "rejected") throw read.reason;
            const o = await this.one(a, read.value.market, read.value.healthFactor, headOf, replaces);
            if (o) out.push(o);
          } finally {
            if (replaces && !this.pending.has(a.account)) await this.cancel(a, replaces);
          }
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          this.log("liquidation failed", { account: a.account, marketId: a.marketId, message });
          out.push({ ...a, decision: { kind: "error", message } });
        }
      }
    }
    return out;
  }

  private async reconcile(a: Account, headOf: () => Promise<bigint>): Promise<Reconciled> {
    const pending = this.pending.get(a.account);
    if (!pending || !this.chain.receipt) return undefined;
    let status = await this.chain.receipt(pending.hash);
    if (status === "pending") {
      // Its nonce was taken by another transaction: it never mines (read the receipt once more, it may just have).
      const replaced = (await this.chain.nonceUsed?.(pending.hash)) === true;
      if (replaced) status = await this.chain.receipt(pending.hash);
      if (status === "pending") {
        const age = (await headOf()) - pending.sentAt;
        if (!replaced && age < PENDING_BLOCKS) return { outcome: { ...a, decision: { kind: "pending" } } };
        this.pending.delete(a.account);
        this.log("ALERT: a sent liquidation was not mined; deciding again", { account: a.account, hash: pending.hash, reason: replaced ? "nonce taken by another transaction" : `no receipt after ${age} blocks` });
        return replaced ? {} : { replaces: pending.hash };
      }
    }
    this.pending.delete(a.account);
    if (status === "reverted") throw new Error(`Transaction ${pending.hash} reverted`);
    if (!pending.approval) {
      this.sell(pending.sales);
      return { outcome: { ...a, decision: pending.decision, hash: pending.hash } };
    }
    return undefined;
  }

  /** Frees the nonce of a stuck transaction nothing replaced, so the wallet's later sends are not held behind it. */
  private async cancel(a: Account, hash: Hash): Promise<void> {
    try {
      const cancel = await this.chain.cancel?.(hash);
      if (cancel) this.log("stuck transaction cancelled", { account: a.account, hash, cancel });
    } catch (e) {
      this.log("ALERT: could not cancel a stuck transaction", { account: a.account, hash, message: e instanceof Error ? e.message : String(e) });
    }
  }

  private async one(a: Account, m: Market, healthFactor: bigint, headOf: () => Promise<bigint>, replaces?: Hash): Promise<Outcome | undefined> {
    if (healthFactor >= ONE) return undefined;

    const reserves = this.config.spokeDebtReserves?.get(m.spoke.toLowerCase()) ?? this.config.debtReserves;
    if (reserves.length === 0) return undefined;
    const oracle = await this.chain.read<Address>({ address: m.spoke, abi: spokeAbi, functionName: "ORACLE" });
    const debtAssets: Address[] = [];
    const reads = await Promise.allSettled(reserves.map(async (reserveId): Promise<Candidate | null> => {
      const [debt, reserve, price] = await Promise.all([
        this.chain.read<bigint>({ address: m.spoke, abi: spokeAbi, functionName: "getUserTotalDebt", args: [reserveId, a.account] }),
        this.chain.read<{ underlying: Address; decimals: number }>({ address: m.spoke, abi: spokeAbi, functionName: "getReserve", args: [reserveId] }),
        this.chain.read<bigint>({ address: oracle, abi: aaveOracleAbi, functionName: "getReservePrice", args: [reserveId] }),
      ]);
      debtAssets.push(reserve.underlying);
      if (debt === 0n) return null;
      if (price <= 0n) throw new Error(`Reserve ${reserveId} has no current price`);
      const balance = await this.chain.read<bigint>({ address: reserve.underlying, abi: erc20Abi, functionName: "balanceOf", args: [this.operator] });
      return { reserveId, debt, asset: reserve.underlying, value: debt * price / 10n ** BigInt(reserve.decimals), balance };
    }));
    const candidates = reads.flatMap((r) => r.status === "fulfilled" && r.value ? [r.value] : []);
    candidates.sort((x, y) => x.value === y.value ? 0 : x.value > y.value ? -1 : 1);
    const failed = reads.find((r) => r.status === "rejected");
    const flash = this.config.flashLiquidator;
    const flashBorrower = flash ? await this.chain.read<boolean>({ address: flash, abi: flashLiquidatorAbi, functionName: "isFlashBorrower" }).catch(() => false) : false;
    let failure: unknown = failed?.reason;
    for (const candidate of candidates) {
      const inputs = { healthFactor, debt: candidate.debt, balance: candidate.balance };
      const preferred = decide({ ...inputs, flash: flash !== undefined, flashBorrower });
      const decisions = preferred.kind === "flash"
        ? [preferred, decide({ ...inputs, flash: false, flashBorrower: false })]
        : [preferred];
      for (const decision of decisions) {
        if (decision.kind === "skip" || decision.kind === "unfunded") continue;
        let prepared: Prepared;
        try {
          prepared = await this.prepare(a, m, candidate, decision, debtAssets);
        } catch (error) {
          failure = error;
          continue;
        }
        if (this.chain.submit && this.chain.receipt) {
          const hash = await this.chain.submit(prepared.call, replaces);
          this.pending.set(a.account, { hash, approval: prepared.approval, decision, sentAt: await headOf(), ...(prepared.sales ? { sales: prepared.sales } : {}) });
          return { ...a, decision: { kind: "pending" } };
        }
        const hash = await this.chain.send(prepared.call);
        this.sell(prepared.sales);
        return { ...a, decision, hash };
      }
    }
    if (failure !== undefined) throw failure;
    const best = candidates[0];
    if (!best) return undefined;
    this.log("ALERT: no funds and no flash path for a liquidatable account", { account: a.account, debt: best.debt });
    return { ...a, decision: { kind: "unfunded", debt: best.debt } };
  }

  private sell(sales: readonly InventorySale[] | undefined): void {
    if (!this.inventory || !sales) return;
    for (const sale of sales) this.inventory.record(sale);
  }

  private async prepare(a: Account, m: Market, candidate: Candidate, decision: ExecutableDecision, debtAssets: readonly Address[]): Promise<Prepared> {
    const { asset, reserveId } = candidate;
    const params = { marketId: a.marketId, debtReserveId: reserveId, account: a.account, debtToCover: 0n, minAmount0: 0n, minAmount1: 0n, receiver: this.operator };

    if (decision.kind === "direct") {
      const module = this.config.liquidationModule;
      const allowance = await this.chain.read<bigint>({ address: asset, abi: erc20Abi, functionName: "allowance", args: [this.operator, module] });
      if (allowance < decision.debtToCover) {
        // One unlimited approval: an exact one fell behind the debt's interest by the next pass. A token that refuses to
        // change a non-zero allowance is set to 0 first.
        const approve = (amount: bigint) => ({ address: asset, abi: erc20Abi, functionName: "approve", args: [module, amount], account: this.operator });
        const unlimited = approve(maxUint256);
        const steps = allowance > 0n && !(await this.chain.simulate(unlimited).then(() => true, () => false)) ? [approve(0n), unlimited] : [unlimited];
        if (this.chain.submit && this.chain.receipt) return { call: steps[0]!, approval: true };
        for (const step of steps) await this.chain.send(step);
      }
      const call = { address: module, abi: liquidationModuleAbi, functionName: "liquidate", args: [{ ...params, debtToCover: decision.debtToCover }], account: this.operator } as const;
      // The simulated payout is what the inventory sells once the liquidation is confirmed (capped by the balance then).
      const result = await this.chain.simulate<{ amount0?: bigint; amount1?: bigint } | undefined>(call);
      const sales = [
        { token: m.token0, amount: result?.amount0 ?? 0n, buyToken: asset },
        { token: m.token1, amount: result?.amount1 ?? 0n, buyToken: asset },
      ].filter((s) => s.amount > 0n && s.token.toLowerCase() !== asset.toLowerCase());
      return { call, approval: false, sales };
    }
    const flash = this.config.flashLiquidator!;
    const tokens = [m.token0, m.token1].filter((t) => t.toLowerCase() !== asset.toLowerCase());
    const ctx = { connectors: [m.token0, m.token1, ...debtAssets, ...this.config.routeConnectors], marketPool: await this.poolKey(a.marketId, m) };
    const routes = new Map<string, Route | null>();
    for (const token of tokens) {
      const route = await this.routes.route(token, asset, ctx);
      if (!route) this.log("no route: the pool token goes to the bot unsold", { token, debtAsset: asset });
      routes.set(token.toLowerCase(), route);
    }
    const swaps = buildSwaps(this.config.universalRouter!, this.config.v4ExactInput!, asset, routes, tokens);
    const request = { params, flashAmount: decision.flashAmount, swaps, maxTopUp: this.config.maxTopUp, minProfit: 0n, recipient: this.operator };
    const base = { address: flash, abi: flashLiquidatorAbi, functionName: "flashLiquidate", account: this.operator } as const;
    const profit = await this.chain.simulate<bigint>({ ...base, args: [request] });
    return { call: { ...base, args: [{ ...request, minProfit: minProfit(profit, this.config.profitSlippageBps) }] }, approval: false };
  }

  /** The market's own v4 pool, for a Uniswap v4 integration; null for any other (its LPVault has no `poolKey`). */
  private poolKey(marketId: bigint, m: Market): Promise<PoolKey | null> {
    let known = this.poolKeys.get(marketId);
    if (!known) {
      known = this.chain
        .read<{ currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }>({ address: m.lpVault, abi: v4IntegrationAbi, functionName: "poolKey", args: [m.pool] })
        .then((k) => (k && Number(k.tickSpacing) !== 0 ? { currency0: k.currency0, currency1: k.currency1, fee: Number(k.fee), tickSpacing: Number(k.tickSpacing), hooks: k.hooks } : null))
        .catch(() => null);
      this.poolKeys.set(marketId, known);
    }
    return known;
  }

  private async market(marketId: bigint): Promise<Market> {
    const known = this.markets.get(marketId);
    if (known) return known;
    const module = this.config.liquidationModule;
    this.contracts ??= Promise.all([
      this.chain.read<Address>({ address: module, abi: liquidationModuleAbi, functionName: "RISK_MODULE" }),
      this.chain.read<Address>({ address: module, abi: liquidationModuleAbi, functionName: "LP_VAULT" }),
    ]).catch((error) => {
      this.contracts = undefined;
      throw error;
    });
    const market = this.contracts.then(async ([riskModule, lpVault]) => {
      const [risk, vault] = await Promise.all([
        this.chain.read<{ spoke: Address }>({ address: riskModule, abi: riskModuleAbi, functionName: "getMarket", args: [marketId] }),
        this.chain.read<{ pool: Hex; token0: Address; token1: Address }>({ address: lpVault, abi: lpVaultAbi, functionName: "getMarket", args: [marketId] }),
      ]);
      return { spoke: risk.spoke, token0: vault.token0, token1: vault.token1, pool: vault.pool, lpVault };
    }).catch((error) => {
      this.markets.delete(marketId);
      throw error;
    });
    this.markets.set(marketId, market);
    return market;
  }
}
