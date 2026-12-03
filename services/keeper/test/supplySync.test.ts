// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The supply sync: a liquidated account is checked for a remint entitlement and `syncSupply` is sent only when its
// simulation mints more than zero; a second sync sends nothing; checks, sends and retries are bounded; nothing is sent
// while halted or in dry-run; the sweep re-checks known accounts in turn behind the liquidated ones.

import { describe, expect, it } from "vitest";
import type { Chain, ReadCall, WriteCall } from "@avana/liquidator/bot";
import type { Address, Hash } from "viem";
import { SYNC_CHECKS_PER_PASS, SYNC_MAX_ATTEMPTS, SYNC_PENDING_BLOCKS, SYNC_SENDS_PER_PASS, SupplySync } from "../src/supplySync.ts";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const ADAPTER = A(0x103);
const MODULE = A(0x102);
const SIGNER = A(0x55);
const TARGETS = [{ integrationId: 1, aaveAdapter: ADAPTER, liquidationModule: MODULE }];
const wallet = (account: Address) => `0x${account.slice(4)}ee` as Address;

/** A node that knows each account's entitlement and what `syncSupply` would mint for it; a sync spends both. */
class FakeChain implements Chain {
  entitlement = new Map<string, bigint>();
  mintable = new Map<string, bigint>();
  receipts = new Map<Hash, "pending" | "success" | "reverted">();
  simulateError: Error | null = null;
  simulated: WriteCall[] = [];
  submitted: WriteCall[] = [];
  reads: ReadCall[] = [];
  private n = 0;

  set(account: Address, marketId: bigint, entitlement: bigint, mintable = entitlement) {
    this.entitlement.set(`${account}:${marketId}`, entitlement);
    this.mintable.set(`${account}:${marketId}`, mintable);
  }
  async getBlockNumber() {
    return 0n;
  }
  async getAccountCreatedLogs() {
    return [];
  }
  async read<T>(c: ReadCall): Promise<T> {
    this.reads.push(c);
    if (c.functionName === "OWNER") return wallet(c.address) as T;
    if (c.functionName === "remintEntitlement") return (this.entitlement.get(`${c.args![0]}:${c.args![1]}`) ?? 0n) as T;
    throw new Error(`unexpected read ${c.functionName}`);
  }
  private accountOf(c: WriteCall): Address {
    return `0x00${(c.args![0] as string).slice(2, 40)}` as Address;
  }
  async simulate<T>(c: WriteCall): Promise<T> {
    this.simulated.push(c);
    if (this.simulateError) throw this.simulateError;
    return (this.mintable.get(`${this.accountOf(c)}:${c.args![1]}`) ?? 0n) as T;
  }
  async send(c: WriteCall): Promise<Hash> {
    return this.submit(c);
  }
  async submit(c: WriteCall): Promise<Hash> {
    this.submitted.push(c);
    const key = `${this.accountOf(c)}:${c.args![1]}`;
    this.entitlement.set(key, 0n);
    this.mintable.set(key, 0n);
    const hash = `0x${(++this.n).toString(16).padStart(64, "0")}` as Hash;
    this.receipts.set(hash, "pending");
    return hash;
  }
  async receipt(hash: Hash) {
    return this.receipts.get(hash) ?? "pending";
  }
}

const setup = (mode: "on" | "dry-run" = "on") => {
  const chain = new FakeChain();
  return { chain, sync: new SupplySync(chain, SIGNER, TARGETS, mode) };
};

describe("SupplySync", () => {
  it("sends syncSupply for the account's wallet once the simulation would mint, and follows its receipt", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc1), 7n, 40n);
    sync.noteLiquidated(MODULE.toUpperCase().replace("0X", "0x"), A(0xc1), 7n);
    const sent = await sync.step(10n, false);
    expect(sent).toMatchObject([{ kind: "sent", integrationId: 1, account: A(0xc1), wallet: wallet(A(0xc1)), marketId: 7n, minted: 40n }]);
    expect(chain.submitted[0]).toMatchObject({ address: ADAPTER, functionName: "syncSupply", args: [wallet(A(0xc1)), 7n], account: SIGNER });
    expect(await sync.step(11n, false)).toEqual([]); // still pending: nothing sent again
    chain.receipts.set(sent[0]!.kind === "sent" ? sent[0]!.hash : "0x", "success");
    expect(await sync.step(12n, false)).toMatchObject([{ kind: "synced", minted: 40n }]);
    // The check after a confirmed sync finds nothing left and drops the account without sending.
    expect(await sync.step(13n, false)).toEqual([]);
    expect([chain.submitted.length, sync.queued]).toEqual([1, 0]);
  });

  it("is idempotent: a second liquidation record for an account already synced sends nothing", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc1), 7n, 40n);
    sync.noteSent(1, A(0xc1), 7n);
    await sync.step(10n, false);
    sync.noteLiquidated(MODULE, A(0xc1), 7n);
    sync.noteSent(1, A(0xc1), 7n);
    expect(await sync.step(11n, false)).toEqual([]);
    expect(chain.submitted).toHaveLength(1);
  });

  it("drops an account without entitlement before simulating, and one whose simulation mints 0 without sending", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc2), 7n, 50n, 0n);
    sync.noteSent(1, A(0xc1), 7n);
    sync.noteSent(1, A(0xc2), 7n);
    expect(await sync.step(10n, false)).toEqual([]);
    expect(chain.simulated.map((c) => c.args![0])).toEqual([wallet(A(0xc2))]);
    expect([chain.submitted.length, sync.queued]).toEqual([0, 0]);
  });

  it("ignores a liquidation of a LiquidationModule outside the manifest", async () => {
    const { chain, sync } = setup();
    sync.noteLiquidated(A(0x999), A(0xc1), 7n);
    expect([sync.queued, chain.reads.length]).toEqual([0, 0]);
  });

  it("sends nothing while halted and keeps the account queued for after the resume", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc1), 7n, 40n);
    sync.noteSent(1, A(0xc1), 7n);
    expect(await sync.step(10n, true)).toEqual([]);
    expect([chain.reads.length, chain.submitted.length, sync.queued]).toEqual([0, 0, 1]);
    expect(await sync.step(11n, false)).toMatchObject([{ kind: "sent" }]);
  });

  it("only logs in dry-run", async () => {
    const { chain, sync } = setup("dry-run");
    chain.set(A(0xc1), 7n, 40n);
    sync.noteSent(1, A(0xc1), 7n);
    expect(await sync.step(10n, false)).toMatchObject([{ kind: "would-sync", minted: 40n }]);
    expect([chain.submitted.length, sync.queued]).toEqual([0, 0]);
  });

  it("bounds sends and checks per pass", async () => {
    const { chain, sync } = setup();
    for (let i = 0; i < SYNC_CHECKS_PER_PASS + 4; i++) {
      chain.set(A(0xc00 + i), 7n, 10n);
      sync.noteSent(1, A(0xc00 + i), 7n);
    }
    const events = await sync.step(10n, false);
    expect(events.filter((e) => e.kind === "sent")).toHaveLength(SYNC_SENDS_PER_PASS);
    expect(chain.reads.filter((r) => r.functionName === "remintEntitlement")).toHaveLength(SYNC_CHECKS_PER_PASS);
  });

  it("backs off a failed simulation in blocks and drops it after the last attempt", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc1), 7n, 40n);
    chain.simulateError = new Error("execution reverted: ReceiveSharesEnabled(7)");
    sync.noteSent(1, A(0xc1), 7n);
    expect(await sync.step(10n, false)).toMatchObject([{ kind: "failed", attempts: 1, dropped: false }]);
    expect(await sync.step(11n, false)).toEqual([]); // waits 2 blocks
    let head = 12n;
    let last;
    for (let attempt = 2; attempt <= SYNC_MAX_ATTEMPTS; attempt++) {
      const events = await sync.step(head, false);
      last = events[0];
      expect(last).toMatchObject({ kind: "failed", attempts: attempt });
      head += 2n ** BigInt(attempt) > 256n ? 256n : 2n ** BigInt(attempt);
    }
    expect(last).toMatchObject({ dropped: true });
    expect([sync.queued, chain.submitted.length]).toEqual([0, 0]);
  });

  it("retries a reverted transaction after a backoff", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc1), 7n, 40n);
    sync.noteSent(1, A(0xc1), 7n);
    const [sent] = await sync.step(10n, false);
    chain.receipts.set(sent!.kind === "sent" ? sent!.hash : "0x", "reverted");
    chain.set(A(0xc1), 7n, 40n); // the revert spent nothing
    expect(await sync.step(11n, false)).toMatchObject([{ kind: "failed", attempts: 1 }]);
    expect(await sync.step(13n, false)).toMatchObject([{ kind: "sent" }]);
  });

  it("gives up on a transaction with no receipt after SYNC_PENDING_BLOCKS and checks the account again", async () => {
    const { chain, sync } = setup();
    chain.set(A(0xc1), 7n, 40n);
    sync.noteSent(1, A(0xc1), 7n);
    await sync.step(10n, false);
    chain.set(A(0xc1), 7n, 40n); // the transaction never landed
    expect(await sync.step(10n + SYNC_PENDING_BLOCKS - 1n, false)).toEqual([]);
    expect(await sync.step(10n + SYNC_PENDING_BLOCKS, false)).toMatchObject([{ kind: "failed", attempts: 1, dropped: false }]);
    expect(await sync.step(12n + SYNC_PENDING_BLOCKS, false)).toMatchObject([{ kind: "sent" }]);
  });

  it("sweeps known accounts in turn, behind accounts seen liquidated, while the queue is short", async () => {
    const { chain, sync } = setup();
    const accounts = Array.from({ length: 12 }, (_, i) => ({ account: A(0xd00 + i), marketId: 7n }));
    chain.set(A(0xc1), 7n, 40n);
    sync.sweep(1, accounts);
    sync.noteLiquidated(MODULE, A(0xc1), 7n);
    const first = chain.reads.length;
    await sync.step(10n, false);
    const checked = chain.reads.filter((r) => r.functionName === "remintEntitlement").map((r) => r.args![0]);
    expect(first).toBe(0);
    expect(checked[0]).toBe(A(0xc1));
    expect(checked.slice(1)).toEqual(accounts.slice(0, 8).map((a) => a.account));
    chain.reads.length = 0;
    sync.sweep(1, accounts);
    await sync.step(11n, false);
    const next = chain.reads.filter((r) => r.functionName === "remintEntitlement").map((r) => r.args![0]);
    expect(next).toContain(A(0xd08));
    expect(next).toContain(A(0xd00)); // wrapped around
  });
});
