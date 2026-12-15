// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Supply sync after a partial liquidation. When a liquidation seizes more vault tokens than the credit it unwinds (a
// narrow LP position), the LiquidationModule records a remint entitlement for the account, and the account's Aave
// supply stays below its retained credit until `AaveAdapter.syncSupply(wallet, marketId)` re-mints and re-supplies the
// difference. `syncSupply` is permissionless; the runner calls it for every account it saw liquidated (its own
// confirmed liquidations and the stream's `LiquidationModule.Liquidated` records), and re-checks a few known accounts
// per pass in turn, so a liquidation it missed (RPC discovery, a restart) is still synced.
//
// A candidate is first read for its entitlement (`remintEntitlement`); with one, `syncSupply` is simulated from the
// runner's signer, and the transaction is sent only when the simulation mints more than zero. A minted amount of zero
// drops the candidate, so a second sync for the same liquidation never sends. Checks, sends and retries are bounded
// per pass; a failed check backs off in blocks and is dropped after `SYNC_MAX_ATTEMPTS`. Halted, nothing is sent.

import { type Address, type Hash, parseAbi } from "viem";
import { aaveAdapterAbi, liquidationModuleAbi } from "@avana/protocol/abis";
import type { Account, Chain, WriteCall } from "@avana/liquidator/bot";

/** `on` sends, `dry-run` simulates and logs what it would send, `off` does nothing. */
export type SupplySyncMode = "on" | "dry-run" | "off";

/** Candidate checks (an entitlement read, then a simulation) and receipt reads per pass. */
export const SYNC_CHECKS_PER_PASS = 16;
/** `syncSupply` transactions sent per pass, one after another from the runner's wallet. */
export const SYNC_SENDS_PER_PASS = 4;
/** Known accounts of each integration queued for a re-check per pass, in turn. */
export const SYNC_SWEEP_PER_PASS = 8;
/** A candidate whose check or transaction failed this many times in a row is dropped. */
export const SYNC_MAX_ATTEMPTS = 8;
/** A sent transaction with no receipt after this many blocks counts as failed, and the account is checked again. */
export const SYNC_PENDING_BLOCKS = 64n;
/** The longest wait between two attempts, in blocks; the wait doubles from 2 blocks. */
export const SYNC_MAX_BACKOFF_BLOCKS = 256n;

const accountProxyAbi = parseAbi(["function OWNER() view returns (address)"]);

export interface SyncTarget {
  readonly integrationId: number;
  readonly aaveAdapter: Address;
  readonly liquidationModule: Address;
}

type Subject = { readonly integrationId: number; readonly account: Address; readonly marketId: bigint };

export type SupplySyncEvent =
  | (Subject & { readonly kind: "sent"; readonly wallet: Address; readonly minted: bigint; readonly hash: Hash })
  | (Subject & { readonly kind: "synced"; readonly wallet: Address; readonly minted: bigint; readonly hash: Hash })
  | (Subject & { readonly kind: "would-sync"; readonly wallet: Address; readonly minted: bigint })
  | (Subject & { readonly kind: "failed"; readonly message: string; readonly attempts: number; readonly dropped: boolean });

interface Candidate {
  readonly target: SyncTarget;
  readonly account: Address;
  readonly marketId: bigint;
  /** The first block at which it is checked again. */
  notBefore: bigint;
  /** Seen liquidated, so checked before the sweep's candidates. */
  liquidated: boolean;
  attempts: number;
  pending?: { readonly hash: Hash; readonly wallet: Address; readonly minted: bigint; readonly sentAt: bigint };
}

export class SupplySync {
  private readonly queue = new Map<string, Candidate>();
  private readonly owners = new Map<Address, Promise<Address>>();
  private readonly sweepCursor = new Map<number, number>();
  private readonly byIntegration: ReadonlyMap<number, SyncTarget>;
  private readonly byModule: ReadonlyMap<string, SyncTarget>;

  constructor(
    private readonly chain: Chain,
    private readonly operator: Address,
    targets: readonly SyncTarget[],
    private readonly mode: Exclude<SupplySyncMode, "off">,
  ) {
    this.byIntegration = new Map(targets.map((t) => [t.integrationId, t]));
    this.byModule = new Map(targets.map((t) => [t.liquidationModule.toLowerCase(), t]));
  }

  /** Candidates waiting for a check or a receipt. */
  get queued(): number {
    return this.queue.size;
  }

  /** A `LiquidationModule.Liquidated` record of one of the manifest's LiquidationModules: checked at the next pass. */
  noteLiquidated(liquidationModule: string, account: Address, marketId: bigint): void {
    const target = this.byModule.get(liquidationModule.toLowerCase());
    if (target) this.enqueue(target, account, marketId, true);
  }

  /** A liquidation this runner sent and saw confirmed: checked at the next pass. */
  noteSent(integrationId: number, account: Address, marketId: bigint): void {
    const target = this.byIntegration.get(integrationId);
    if (target) this.enqueue(target, account, marketId, true);
  }

  /**
   * Queues the next `SYNC_SWEEP_PER_PASS` of the integration's known accounts that are not queued already, while fewer
   * than `SYNC_CHECKS_PER_PASS` candidates wait, so the sweep never delays a liquidated account.
   */
  sweep(integrationId: number, accounts: readonly Account[]): void {
    const target = this.byIntegration.get(integrationId);
    if (!target || accounts.length === 0 || this.queue.size >= SYNC_CHECKS_PER_PASS) return;
    let at = (this.sweepCursor.get(integrationId) ?? 0) % accounts.length;
    for (let i = 0; i < Math.min(SYNC_SWEEP_PER_PASS, accounts.length); i++) {
      const a = accounts[at]!;
      this.enqueue(target, a.account, a.marketId, false);
      at = (at + 1) % accounts.length;
    }
    this.sweepCursor.set(integrationId, at);
  }

  /** One pass: follows sent transactions, then checks the due candidates and, unless halted or dry-run, sends. */
  async step(head: bigint, halted: boolean): Promise<SupplySyncEvent[]> {
    const events: SupplySyncEvent[] = [];
    let checks = 0;
    let sends = 0;
    const order = [...this.queue].sort(([, x], [, y]) => Number(y.liquidated || y.pending !== undefined) - Number(x.liquidated || x.pending !== undefined));
    // The due candidates' entitlement reads leave together (one Multicall3 call on a batched chain), not one per check.
    const entitlements = new Map<string, Promise<{ ok: true; value: bigint } | { ok: false; error: unknown }>>();
    if (!halted) {
      for (const [key, c] of order) {
        if (entitlements.size >= SYNC_CHECKS_PER_PASS) break;
        if (c.pending || head < c.notBefore) continue;
        entitlements.set(key, this.entitlement(c).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error })));
      }
    }
    for (const [key, c] of order) {
      if (checks >= SYNC_CHECKS_PER_PASS) break;
      const subject = { integrationId: c.target.integrationId, account: c.account, marketId: c.marketId };
      try {
        if (c.pending) {
          checks++;
          const status = this.chain.receipt ? await this.chain.receipt(c.pending.hash) : "success";
          const sent = c.pending;
          if (status === "pending") {
            if (head - sent.sentAt < SYNC_PENDING_BLOCKS) continue;
            delete c.pending;
            throw new Error(`Transaction ${sent.hash} has no receipt after ${SYNC_PENDING_BLOCKS} blocks`);
          }
          delete c.pending;
          if (status === "reverted") throw new Error(`Transaction ${sent.hash} reverted`);
          events.push({ ...subject, kind: "synced", wallet: sent.wallet, minted: sent.minted, hash: sent.hash });
          // Checked once more next block: a mint capped by the market's backing headroom can leave entitlement behind.
          this.settled(c, head);
          continue;
        }
        if (halted || head < c.notBefore) continue;
        checks++;
        const read = await (entitlements.get(key) ?? this.entitlement(c).then((value) => ({ ok: true as const, value })));
        if (!read.ok) throw read.error;
        const entitlement = read.value;
        if (entitlement === 0n) {
          this.queue.delete(key);
          continue;
        }
        const wallet = await this.owner(c.account);
        const call: WriteCall = { address: c.target.aaveAdapter, abi: aaveAdapterAbi, functionName: "syncSupply", args: [wallet, c.marketId], account: this.operator };
        const minted = await this.chain.simulate<bigint>(call);
        if (minted === 0n) {
          this.queue.delete(key);
          continue;
        }
        if (this.mode === "dry-run") {
          events.push({ ...subject, kind: "would-sync", wallet, minted });
          this.queue.delete(key);
          continue;
        }
        if (sends >= SYNC_SENDS_PER_PASS) continue;
        sends++;
        if (this.chain.submit && this.chain.receipt) {
          const hash = await this.chain.submit(call);
          c.pending = { hash, wallet, minted, sentAt: head };
          events.push({ ...subject, kind: "sent", wallet, minted, hash });
        } else {
          const hash = await this.chain.send(call);
          events.push({ ...subject, kind: "synced", wallet, minted, hash });
          this.settled(c, head);
        }
      } catch (e) {
        c.attempts++;
        const dropped = c.attempts >= SYNC_MAX_ATTEMPTS;
        if (dropped) this.queue.delete(key);
        else {
          const wait = 2n ** BigInt(c.attempts);
          c.notBefore = head + (wait < SYNC_MAX_BACKOFF_BLOCKS ? wait : SYNC_MAX_BACKOFF_BLOCKS);
        }
        events.push({ ...subject, kind: "failed", message: e instanceof Error ? e.message : String(e), attempts: c.attempts, dropped });
      }
    }
    return events;
  }

  private settled(c: Candidate, head: bigint): void {
    c.attempts = 0;
    c.notBefore = head + 1n;
  }

  /** A new liquidation makes the candidate due at once; a sweep only adds an account that is not queued. */
  private enqueue(target: SyncTarget, account: Address, marketId: bigint, liquidated: boolean): void {
    const key = `${target.integrationId}:${account.toLowerCase()}:${marketId}`;
    const known = this.queue.get(key);
    if (!known) {
      this.queue.set(key, { target, account, marketId, notBefore: 0n, attempts: 0, liquidated });
      return;
    }
    if (liquidated && !known.pending) {
      known.notBefore = 0n;
      known.attempts = 0;
      known.liquidated = true;
    }
  }

  private entitlement(c: Candidate): Promise<bigint> {
    return this.chain.read<bigint>({ address: c.target.liquidationModule, abi: liquidationModuleAbi, functionName: "remintEntitlement", args: [c.account, c.marketId] });
  }

  /** The wallet an account belongs to (`AccountProxy.OWNER`), read once. */
  private owner(account: Address): Promise<Address> {
    const key = account.toLowerCase() as Address;
    let known = this.owners.get(key);
    if (!known) {
      known = this.chain.read<Address>({ address: account, abi: accountProxyAbi, functionName: "OWNER" }).catch((error) => {
        this.owners.delete(key);
        throw error;
      });
      this.owners.set(key, known);
    }
    return known;
  }
}
