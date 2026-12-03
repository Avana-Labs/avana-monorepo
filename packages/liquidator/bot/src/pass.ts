// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One pass over the known accounts: read each health factor, and liquidate every account below 1 through the
// LiquidationModule, with the bot's own funds or through the FlashLiquidator. Every send is simulated first.

import type { Address, Hash } from "viem";
import { aaveOracleAbi, erc20Abi, flashLiquidatorAbi, liquidationModuleAbi, lpVaultAbi, riskModuleAbi, spokeAbi } from "./abis.ts";
import type { Chain, WriteCall } from "./chain.ts";
import type { Config } from "./config.ts";
import { type Decision, ONE, decide, minProfit } from "./decide.ts";
import type { Account } from "./discovery.ts";
import { buildSwaps } from "./swaps.ts";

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
}

type Candidate = { reserveId: bigint; debt: bigint; asset: Address; value: bigint; balance: bigint };
type ExecutableDecision = Extract<Decision, { kind: "direct" | "flash" }>;
type Pending = { hash: Hash; approval: boolean; decision: ExecutableDecision };
const HEALTH_READ_BATCH = 32;

export class LiquidationBot {
  private contracts?: Promise<readonly [Address, Address]>;
  private readonly markets = new Map<bigint, Promise<Market>>();
  private readonly pending = new Map<Address, Pending>();

  constructor(
    private readonly chain: Chain,
    private readonly config: Config,
    private readonly operator: Address,
    private readonly log: Log = () => {},
  ) {}

  async pass(accounts: readonly Account[]): Promise<Outcome[]> {
    const out: Outcome[] = [];
    for (let offset = 0; offset < accounts.length; offset += HEALTH_READ_BATCH) {
      const batch = accounts.slice(offset, offset + HEALTH_READ_BATCH);
      const receiptChecks = Promise.allSettled(batch.map((a) => this.reconcile(a)));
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
          if (receipt.value) {
            out.push(receipt.value);
            continue;
          }
          if (read.status === "rejected") throw read.reason;
          const o = await this.one(a, read.value.market, read.value.healthFactor);
          if (o) out.push(o);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          this.log("liquidation failed", { account: a.account, marketId: a.marketId, message });
          out.push({ ...a, decision: { kind: "error", message } });
        }
      }
    }
    return out;
  }

  private async reconcile(a: Account): Promise<Outcome | undefined> {
    const pending = this.pending.get(a.account);
    if (pending && this.chain.receipt) {
      const status = await this.chain.receipt(pending.hash);
      if (status === "pending") return { ...a, decision: { kind: "pending" } };
      this.pending.delete(a.account);
      if (status === "reverted") throw new Error(`Transaction ${pending.hash} reverted`);
      if (!pending.approval) return { ...a, decision: pending.decision, hash: pending.hash };
    }
  }

  private async one(a: Account, m: Market, healthFactor: bigint): Promise<Outcome | undefined> {
    if (healthFactor >= ONE) return undefined;

    const reserves = this.config.spokeDebtReserves?.get(m.spoke.toLowerCase()) ?? this.config.debtReserves;
    if (reserves.length === 0) return undefined;
    const oracle = await this.chain.read<Address>({ address: m.spoke, abi: spokeAbi, functionName: "ORACLE" });
    const reads = await Promise.allSettled(reserves.map(async (reserveId): Promise<Candidate | null> => {
      const [debt, reserve, price] = await Promise.all([
        this.chain.read<bigint>({ address: m.spoke, abi: spokeAbi, functionName: "getUserTotalDebt", args: [reserveId, a.account] }),
        this.chain.read<{ underlying: Address; decimals: number }>({ address: m.spoke, abi: spokeAbi, functionName: "getReserve", args: [reserveId] }),
        this.chain.read<bigint>({ address: oracle, abi: aaveOracleAbi, functionName: "getReservePrice", args: [reserveId] }),
      ]);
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
        let prepared: { call: WriteCall; approval: boolean };
        try {
          prepared = await this.prepare(a, m, candidate, decision);
        } catch (error) {
          failure = error;
          continue;
        }
        if (this.chain.submit && this.chain.receipt) {
          const hash = await this.chain.submit(prepared.call);
          this.pending.set(a.account, { hash, approval: prepared.approval, decision });
          return { ...a, decision: { kind: "pending" } };
        }
        return { ...a, decision, hash: await this.chain.send(prepared.call) };
      }
    }
    if (failure !== undefined) throw failure;
    const best = candidates[0];
    if (!best) return undefined;
    this.log("ALERT: no funds and no flash path for a liquidatable account", { account: a.account, debt: best.debt });
    return { ...a, decision: { kind: "unfunded", debt: best.debt } };
  }

  private async prepare(a: Account, m: Market, candidate: Candidate, decision: ExecutableDecision): Promise<{ call: WriteCall; approval: boolean }> {
    const { asset, reserveId } = candidate;
    const params = { marketId: a.marketId, debtReserveId: reserveId, account: a.account, debtToCover: 0n, minAmount0: 0n, minAmount1: 0n, receiver: this.operator };

    if (decision.kind === "direct") {
      const module = this.config.liquidationModule;
      const allowance = await this.chain.read<bigint>({ address: asset, abi: erc20Abi, functionName: "allowance", args: [this.operator, module] });
      if (allowance < decision.debtToCover) {
        const approval = { address: asset, abi: erc20Abi, functionName: "approve", args: [module, decision.debtToCover], account: this.operator };
        if (this.chain.submit && this.chain.receipt) return { call: approval, approval: true };
        await this.chain.send(approval);
      }
      const call = { address: module, abi: liquidationModuleAbi, functionName: "liquidate", args: [{ ...params, debtToCover: decision.debtToCover }], account: this.operator } as const;
      await this.chain.simulate(call);
      return { call, approval: false };
    }
    const flash = this.config.flashLiquidator!;
    const swaps = buildSwaps(this.config.swapRouter!, flash, asset, [m.token0, m.token1], this.config.swapLegs);
    const request = { params, flashAmount: decision.flashAmount, swaps, maxTopUp: this.config.maxTopUp, minProfit: 0n, recipient: this.operator };
    const base = { address: flash, abi: flashLiquidatorAbi, functionName: "flashLiquidate", account: this.operator } as const;
    const profit = await this.chain.simulate<bigint>({ ...base, args: [request] });
    return { call: { ...base, args: [{ ...request, minProfit: minProfit(profit, this.config.profitSlippageBps) }] }, approval: false };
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
        this.chain.read<{ token0: Address; token1: Address }>({ address: lpVault, abi: lpVaultAbi, functionName: "getMarket", args: [marketId] }),
      ]);
      return { spoke: risk.spoke, token0: vault.token0, token1: vault.token1 };
    }).catch((error) => {
      this.markets.delete(marketId);
      throw error;
    });
    this.markets.set(marketId, market);
    return market;
  }
}
