// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Every account the AaveAdapter has deployed, from its `AccountCreated` events, read in block ranges and kept between
// passes. (The Ponder indexer serves the same list once the services step rewires the keeper to the new core.)

import type { Address } from "viem";
import type { Chain } from "./chain.ts";

export interface Account {
  readonly account: Address;
  readonly marketId: bigint;
  /** The AaveAdapter that created it, when the set reads several. */
  readonly adapter?: Address;
}

export class AccountSet {
  private readonly seen = new Map<Address, Account>();
  private next: bigint;

  constructor(
    private readonly chain: Chain,
    /** One adapter, or several read in one log query per range. */
    private readonly adapter: Address | readonly Address[],
    fromBlock: bigint,
    private readonly range = 10_000n,
    /** Reads the chain at most this often; between reads the known accounts are returned as they are. */
    private readonly minIntervalMs = 0,
    private readonly now: () => number = Date.now,
  ) {
    this.next = fromBlock;
  }

  private readAt = Number.NEGATIVE_INFINITY;

  /** The accounts `adapter` created, after a refresh (a set over several adapters, read once for all). */
  async refreshFor(adapter: Address): Promise<Account[]> {
    const key = adapter.toLowerCase();
    return (await this.refresh()).filter((a) => a.adapter?.toLowerCase() === key);
  }

  /** Reads new events up to the head and returns every account known. */
  async refresh(): Promise<Account[]> {
    if (this.now() - this.readAt < this.minIntervalMs) return [...this.seen.values()];
    const startedAt = this.now();
    const head = await this.chain.getBlockNumber();
    while (this.next <= head) {
      const to = this.next + this.range - 1n < head ? this.next + this.range - 1n : head;
      for (const a of await this.chain.getAccountCreatedLogs(this.adapter, this.next, to)) this.seen.set(a.account, a);
      this.next = to + 1n;
    }
    this.readAt = startedAt;
    return [...this.seen.values()];
  }
}
