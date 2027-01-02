// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A block with more logs than one mutation can take (thousands of VaultToken approvals in one transaction) is pulled in
// parts, one mutation each, under Convex's transaction limits: it ingests fully and the checkpoint moves past it. A
// block whose hash changes between its parts, or after a run stopped inside it, is rewound and ingested again from
// the new chain; a re-applied part changes nothing.

import { convexTest } from "convex-test";
import { validatePage, withPageHash } from "@avana/export";
import { EXPORT_MAX_RECORDS, EXPORT_SCHEMA_VERSION, type ExportPage, type ExportRecord } from "@avana/services-common/export";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

type Log = { block: bigint; logIndex: number; txHash: `0x${string}`; kind: string; address: `0x${string}`; args: Record<string, unknown> };

const chain = vi.hoisted(() => ({
  logs: [] as Log[],
  hashes: new Map<bigint, string>(),
  finalized: 0n,
  /** Records per page the export serves at most (the client asks for 500). */
  limit: 500,
  /** Called before each page is served, with the request count so far. */
  beforePage: (_n: number): void => {},
  pages: 0,
}));

const hashOf = (block: bigint) => (chain.hashes.get(block) ?? `0x${block.toString(16).padStart(64, "0")}`) as `0x${string}`;
const T0 = Math.floor(Date.now() / 1000) - 3_600;

/** The export's page rules (services/indexer/EXPORT.md, "Pages"), with parts as the client asks for them. */
function servePage(after: bigint | null, afterLogIndex: number | undefined, limit = chain.limit): ExportPage | null {
  chain.beforePage(chain.pages++);
  const through = chain.finalized;
  const fromBlock = after === null ? 0n : afterLogIndex === undefined ? after + 1n : after;
  if (through < fromBlock) return null;
  const rest = chain.logs
    .filter((l) => l.block >= fromBlock && l.block <= through && !(afterLogIndex !== undefined && l.block === after && l.logIndex <= afterLogIndex))
    .sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1));
  let rows = rest.slice(0, limit);
  let toBlock = through;
  let throughLogIndex: number | undefined;
  if (rows.length === limit) {
    const last = rows.at(-1)!;
    const complete = rows.filter((r) => r.block < last.block);
    if (complete.length > 0) {
      rows = complete;
      toBlock = last.block - 1n;
    } else {
      toBlock = last.block;
      throughLogIndex = last.logIndex;
    }
  }
  const blocks = new Map<string, { number: string; hash: `0x${string}`; timestamp: string }>();
  for (const b of [...rows.map((r) => r.block), toBlock]) blocks.set(String(b), { number: String(b), hash: hashOf(b), timestamp: String(T0 + Number(b) * 12) });
  const records: ExportRecord[] = rows.map((r) => ({
    key: `1:${r.txHash}:${r.logIndex}`,
    kind: r.kind,
    blockNumber: String(r.block),
    blockHash: hashOf(r.block),
    txHash: r.txHash,
    logIndex: r.logIndex,
    address: r.address,
    args: r.args,
  }));
  const page = withPageHash({
    schemaVersion: EXPORT_SCHEMA_VERSION,
    chainId: 1,
    after: after === null ? null : afterLogIndex === undefined ? { throughBlock: String(after) } : { throughBlock: String(after), throughLogIndex: afterLogIndex },
    next: throughLogIndex === undefined ? { throughBlock: String(toBlock) } : { throughBlock: String(toBlock), throughLogIndex },
    fromBlock: String(fromBlock),
    toBlock: String(toBlock),
    toBlockHash: hashOf(toBlock),
    blocks: [...blocks.values()],
    records,
    finalizedBlock: String(chain.finalized),
  });
  validatePage(page, 1, after, afterLogIndex);
  return page;
}

vi.mock("../../convex/lib/exportClient.ts", () => ({
  exportClient: () => ({
    pages: async (_chainId: number, after: bigint | null, limit: number = EXPORT_MAX_RECORDS, afterLogIndex?: number) => servePage(after, afterLogIndex, Math.min(limit, chain.limit)),
    series: async () => null,
  }),
}));
vi.mock("../../convex/lib/rpc.ts", async (original) => ({
  ...(await original<object>()),
  rpcClient: () => ({ getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ hash: hashOf(blockNumber) }) }),
}));

const modules = import.meta.glob("../../convex/**/*.*s");

const VAULT = "0x00000000000000000000000000000000000000b1" as const;
const SPENDER = "0x00000000000000000000000000000000000000b2";
const WALLET = "0x00000000000000000000000000000000000000c0";
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
const approvals = (block: bigint, count: number, txHash: `0x${string}`, first = 0): Log[] =>
  Array.from({ length: count }, (_, i) => ({ block, logIndex: first + i, txHash, kind: "VaultToken.Approval", address: VAULT, args: { owner: WALLET, spender: SPENDER, value: "1" } }));

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", { chainId: 1, chainSlug: "chain-1", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: VAULT, release: "test" });
  });
  const pull = () => t.action(internal.ingest.pull.pull, { chainId: 1 });
  const stored = () =>
    t.run(async (ctx) => ({
      logs: (await ctx.db.query("ingestedLogs").collect()).map((l) => `${l.blockNumber}:${l.blockHash.slice(-4)}:${l.key}`).sort(),
      checkpoint: await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", 1)).unique(),
    }));
  return { t, pull, stored };
}

const keysOf = (logs: Log[]) => logs.map((l) => `${l.block}:${hashOf(l.block).slice(-4)}:1:${l.txHash}:${l.logIndex}`).sort();

beforeEach(() => {
  chain.logs = [];
  chain.hashes = new Map();
  chain.finalized = 0n;
  chain.limit = EXPORT_MAX_RECORDS;
  chain.beforePage = () => {};
  chain.pages = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const BIG = 4_500;

describe("a block larger than one mutation", () => {
  test("is more than one mutation can apply whole", async () => {
    const { t } = await setup();
    chain.logs = approvals(11n, BIG, tx(1));
    chain.finalized = 12n;
    const whole = servePage(null, undefined, BIG + 1)!;
    expect(whole.records).toHaveLength(BIG);
    await expect(t.mutation(internal.ingest.apply.applyPage, { chainId: 1, page: whole })).rejects.toThrow(/too many|limit/i);
  });

  test("ingests fully in parts and the checkpoint moves past it", async () => {
    const { pull, stored } = await setup();
    chain.logs = [...approvals(10n, 3, tx(9)), ...approvals(11n, BIG, tx(1)), ...approvals(13n, 2, tx(2))];
    chain.finalized = 14n;
    await pull();
    const s = await stored();
    expect(s.logs).toEqual(keysOf(chain.logs));
    expect(s.checkpoint).toMatchObject({ throughBlock: "14", throughBlockHash: hashOf(14n) });

    // Nothing new: a second run changes nothing.
    await pull();
    expect(await stored()).toEqual(s);
  });

  test("a run that starts a split block ends it, past the 20 pages of a run", async () => {
    const { pull, stored } = await setup();
    chain.limit = 10;
    chain.logs = [...approvals(11n, 300, tx(1)), ...approvals(12n, 1, tx(2))];
    chain.finalized = 12n;
    await pull();
    const s = await stored();
    expect(chain.pages).toBeGreaterThan(30);
    expect(s.logs).toEqual(keysOf(chain.logs));
    expect(s.checkpoint).toMatchObject({ throughBlock: "12" });
  });

  test("a re-applied part changes nothing", async () => {
    const { t, stored } = await setup();
    chain.logs = approvals(11n, 1_200, tx(1));
    chain.finalized = 12n;
    const first = servePage(null, undefined)!;
    expect(first.next).toEqual({ throughBlock: "11", throughLogIndex: 499 });
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: 1, page: first, checkpoint: null })).toEqual({ applied: true });
    const second = servePage(11n, 499)!;
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: 1, page: second, checkpoint: null })).toEqual({ applied: true });
    const once = await stored();
    expect(once.logs).toHaveLength(1_000);
    expect(once.checkpoint).toBeNull();
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: 1, page: second, checkpoint: null })).toEqual({ applied: true });
    expect(await stored()).toEqual(once);
    // The part that ends the block moves the checkpoint; after it, an old part is refused.
    const third = servePage(11n, 999)!;
    expect(third.next).toEqual({ throughBlock: "12" });
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: 1, page: third, checkpoint: null })).toEqual({ applied: true });
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: 1, page: second, checkpoint: null })).toEqual({ applied: false });
    const done = await stored();
    expect(done.logs).toEqual(keysOf(chain.logs));
    expect(done.checkpoint).toMatchObject({ throughBlock: "12", throughBlockHash: hashOf(12n) });
  });
});

describe("a reorg inside a split block", () => {
  const before = [...approvals(10n, 2, tx(9))];
  const replaced = () => {
    chain.hashes.set(11n, `0x${"ee".repeat(32)}`);
    chain.logs = [...before, ...approvals(11n, 700, tx(5)), ...approvals(12n, 1, tx(6))];
  };

  test("between two parts of one run: the parts applied go and the new block is ingested", async () => {
    const { pull, stored } = await setup();
    chain.logs = [...before, ...approvals(11n, 1_600, tx(1))];
    chain.finalized = 10n;
    await pull();
    expect((await stored()).checkpoint).toMatchObject({ throughBlock: "10" });
    chain.finalized = 13n;
    // The second page of this run is the second part of block 11: the block is replaced just before it.
    chain.pages = 0;
    chain.beforePage = (n) => {
      if (n === 1) replaced();
    };
    await pull();
    const s = await stored();
    expect(s.logs).toEqual(keysOf(chain.logs));
    expect(s.logs.some((k) => k.includes(tx(1)))).toBe(false);
    expect(s.checkpoint).toMatchObject({ throughBlock: "13", throughBlockHash: hashOf(13n) });
  });

  test("after a run stopped inside it: the next run drops its parts and ingests the new block", async () => {
    const { pull, stored } = await setup();
    chain.logs = [...before, ...approvals(11n, 1_600, tx(1))];
    chain.finalized = 13n;
    // The run stops after the first part of block 11 (its third page request fails).
    chain.beforePage = (n) => {
      if (n === 2) throw new Error("export could not be reached");
    };
    await expect(pull()).rejects.toThrow(/could not be reached/);
    const stopped = await stored();
    expect(stopped.checkpoint).toMatchObject({ throughBlock: "10" });
    expect(stopped.logs).toHaveLength(502);

    chain.beforePage = () => {};
    replaced();
    await pull();
    const s = await stored();
    expect(s.logs).toEqual(keysOf(chain.logs));
    expect(s.checkpoint).toMatchObject({ throughBlock: "13", throughBlockHash: hashOf(13n) });
  });

  test("a run stopped inside a block that did not change goes on from its parts", async () => {
    const { pull, stored } = await setup();
    chain.logs = [...before, ...approvals(11n, 1_600, tx(1))];
    chain.finalized = 13n;
    chain.beforePage = (n) => {
      if (n === 3) throw new Error("export could not be reached");
    };
    await expect(pull()).rejects.toThrow(/could not be reached/);
    expect((await stored()).logs).toHaveLength(1_002);
    chain.beforePage = () => {};
    await pull();
    const s = await stored();
    expect(s.logs).toEqual(keysOf(chain.logs));
    expect(s.checkpoint).toMatchObject({ throughBlock: "13" });
  });
});
