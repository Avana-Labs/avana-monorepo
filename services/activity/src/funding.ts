// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Funds the activity wallets. On Anvil, test tokens are minted by each token's MINTER (unlocked) and the deployer tops
// up gas, as the local rehearsal's scripts do. On a test network, the configured funder sends ether and tokens (it
// mints a test token whose MINTER it is) within its ether and token budgets; past a budget nothing more is sent.

import { type Address, formatEther, zeroAddress } from "viem";
import { type Actor, type Chain, errorName } from "./chain.ts";
import { type Deployment, ERC20, type Token } from "./deployment.ts";
import type { ChainMode } from "./safety.ts";

export interface FundingOptions {
  readonly mode: ChainMode;
  /** Test networks: the funder, or null for none (wallets must already hold what they spend). */
  readonly funder: Actor | null;
  readonly budgetWei: bigint;
  readonly tokenBudgetUsd: number;
  readonly minWei: bigint;
  readonly targetWei: bigint;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class Funding {
  private spentWei = 0n;
  private spentUsd = 0;
  private readonly minters = new Map<string, Address>();

  constructor(
    private readonly chain: Chain,
    private readonly d: Deployment,
    readonly opts: FundingOptions,
    private readonly log: (message: string, fields?: Record<string, unknown>) => void,
  ) {}

  get funderSpentWei(): bigint {
    return this.spentWei;
  }

  /** Tops `who` up to the target when below the minimum; false when it stays below (a test network out of budget). */
  async gas(who: Address): Promise<boolean> {
    const balance = await this.chain.client.getBalance({ address: who });
    if (balance >= this.opts.minWei) return true;
    const need = this.opts.targetWei - balance;
    if (this.opts.mode === "anvil") {
      await this.anvilEther(who, need);
      return true;
    }
    const funder = this.opts.funder;
    if (!funder || this.spentWei + need > this.opts.budgetWei) {
      this.log("wallet low on gas and no funder budget left", { wallet: who, balance: formatEther(balance) });
      return false;
    }
    await this.chain.sendValue("fund gas", funder, who, need);
    this.spentWei += need;
    return true;
  }

  /** Anvil: ether from the deployer (unlocked), or set outright when the deployer is short. */
  private async anvilEther(who: Address, amount: bigint): Promise<void> {
    const deployer = this.d.deployer;
    const held = await this.chain.client.getBalance({ address: deployer });
    if (held > amount * 2n) {
      await this.chain.rpc("anvil_impersonateAccount", [deployer]);
      await this.chain.sendValue("deployer gas top-up", { address: deployer, account: null }, who, amount);
      return;
    }
    const balance = await this.chain.client.getBalance({ address: who });
    await this.chain.rpc("anvil_setBalance", [who, `0x${(balance + amount).toString(16)}`]);
  }

  private async minter(token: Address): Promise<Address> {
    const k = token.toLowerCase();
    if (!this.minters.has(k)) this.minters.set(k, await this.chain.read<Address>(token, ERC20, "MINTER").catch(() => this.d.deployer));
    return this.minters.get(k)!;
  }

  /** Makes sure `who` holds at least `amount` of `token`; false when it cannot be funded. */
  async token(t: Token, who: Address, amount: bigint): Promise<boolean> {
    if (eq(t.address, zeroAddress)) {
      const balance = await this.chain.client.getBalance({ address: who });
      const need = amount + this.opts.minWei;
      if (balance >= need) return true;
      if (this.opts.mode === "anvil") {
        await this.chain.rpc("anvil_setBalance", [who, `0x${(need + this.opts.targetWei).toString(16)}`]);
        return true;
      }
      return this.funderEther(who, need - balance);
    }
    const held = await this.chain.read<bigint>(t.address, ERC20, "balanceOf", [who]);
    if (held >= amount) return true;
    const missing = amount - held;
    try {
      if (this.opts.mode === "anvil") {
        const minter = await this.minter(t.address);
        await this.chain.rpc("anvil_impersonateAccount", [minter]);
        await this.gas(minter);
        await this.chain.send(`mint ${t.symbol}`, { address: minter, account: null }, { address: t.address, abi: ERC20, functionName: "mint", args: [who, missing] });
        return true;
      }
      const funder = this.opts.funder;
      if (!funder) return false;
      const usd = t.usd8 ? (Number(missing) / 10 ** t.decimals) * (Number(t.usd8) / 1e8) : 0;
      if (this.spentUsd + usd > this.opts.tokenBudgetUsd) {
        this.log("funder token budget reached", { token: t.symbol, spentUsd: this.spentUsd });
        return false;
      }
      if (eq(await this.minter(t.address), funder.address)) {
        await this.chain.send(`mint ${t.symbol}`, funder, { address: t.address, abi: ERC20, functionName: "mint", args: [who, missing] });
      } else {
        const own = await this.chain.read<bigint>(t.address, ERC20, "balanceOf", [funder.address]);
        if (own < missing) {
          this.log("funder holds too little", { token: t.symbol, funder: funder.address });
          return false;
        }
        await this.chain.send(`fund ${t.symbol}`, funder, { address: t.address, abi: ERC20, functionName: "transfer", args: [who, missing] });
      }
      this.spentUsd += usd;
      return true;
    } catch (e) {
      this.log("funding failed", { token: t.symbol, wallet: who, error: errorName(e) });
      return false;
    }
  }

  private async funderEther(who: Address, amount: bigint): Promise<boolean> {
    const funder = this.opts.funder;
    if (!funder || this.spentWei + amount > this.opts.budgetWei) return false;
    await this.chain.sendValue("fund ether", funder, who, amount);
    this.spentWei += amount;
    return true;
  }
}
