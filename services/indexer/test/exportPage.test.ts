// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Export pages over an in-memory `event_log` (EXPORT.md, "Pages"): pages that end at a block boundary are the same
// bytes with or without `split=1`; a block with more records than the limit comes in parts to a client that asks for
// them, each continuing after the last log served, and whole to any other client.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { keccak256, toBytes } from "viem";
import { canonicalJson, type ExportCursor, type ExportPage } from "@avana/services-common";

type Row = { chainId: number; txHash: `0x${string}`; logIndex: number; blockNumber: bigint; blockHash: `0x${string}`; blockTimestamp: bigint; address: `0x${string}`; kind: string; args: unknown };
type Pred = (r: Record<string, unknown>) => boolean;

const store = vi.hoisted(() => ({ logs: [] as unknown[], progress: [] as unknown[], finalized: 0n }));

vi.mock("ponder", () => {
  const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as bigint) < (b as bigint) ? -1 : 1);
  return {
    eq: (c: string, v: unknown): Pred => (r) => cmp(r[c], v) === 0,
    gt: (c: string, v: unknown): Pred => (r) => cmp(r[c], v) > 0,
    gte: (c: string, v: unknown): Pred => (r) => cmp(r[c], v) >= 0,
    lte: (c: string, v: unknown): Pred => (r) => cmp(r[c], v) <= 0,
    and: (...ps: Pred[]): Pred => (r) => ps.every((p) => p(r)),
    or: (...ps: Pred[]): Pred => (r) => ps.some((p) => p(r)),
    asc: (c: string) => c,
  };
});
vi.mock("ponder:schema", () => ({
  default: {
    eventLog: { table: "event_log", chainId: "chainId", blockNumber: "blockNumber", logIndex: "logIndex" },
    chainProgress: { table: "chain_progress", chainId: "chainId" },
  },
}));
vi.mock("ponder:api", () => {
  const H = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;
  return {
    db: {
      select: () => ({
        from: (t: { table: string }) => ({
          where: (p: Pred) => {
            const rows = ((t.table === "event_log" ? store.logs : store.progress) as Record<string, unknown>[]).filter(p);
            return Object.assign(Promise.resolve(rows), {
              orderBy: (...cols: string[]) => ({
                limit: async (n: number) =>
                  [...rows]
                    .sort((a, b) => {
                      for (const c of cols) if (a[c] !== b[c]) return (a[c] as bigint) < (b[c] as bigint) ? -1 : 1;
                      return 0;
                    })
                    .slice(0, n),
              }),
            });
          },
        }),
      }),
    },
    publicClients: {
      chain1: {
        getBlock: async ({ blockTag, blockNumber }: { blockTag?: string; blockNumber?: bigint }) => {
          const n = blockTag === "finalized" ? store.finalized : blockNumber!;
          return { number: n, hash: H(n), timestamp: 1_767_225_600n + n * 12n };
        },
      },
    },
  };
});

import { buildExportPage } from "../src/api/exportPage.ts";

const H = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;
const logs = (block: bigint, count: number, tx = 1): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    chainId: 1,
    txHash: H(BigInt(tx) * 1000n + block),
    logIndex: i,
    blockNumber: block,
    blockHash: H(block),
    blockTimestamp: 1_767_225_600n + block * 12n,
    address: `0x${"b1".padStart(40, "0")}`,
    kind: "VaultToken.Approval",
    args: { owner: `0x${"c0".padStart(40, "0")}`, spender: `0x${"b2".padStart(40, "0")}`, value: "1" },
  }));

function serve(rows: Row[], through: bigint) {
  store.logs = rows;
  // The Progress row of block N is written before N's logs are handled, so N - 1 is the last block served.
  store.progress = [{ chainId: 1, blockNumber: through + 1n }];
  store.finalized = through;
}

async function all(split: boolean, limit = 500): Promise<ExportPage[]> {
  const pages: ExportPage[] = [];
  let after: ExportCursor | null = null;
  for (;;) {
    const page = await buildExportPage(1, after, limit, split);
    if (!page) return pages;
    pages.push(page);
    if (pages.length > 100) throw new Error("the cursor does not advance");
    after = page.next;
    if (page.toBlock === String(store.finalized) && page.next.throughLogIndex === undefined) return pages;
  }
}

const keys = (pages: ExportPage[]) => pages.flatMap((p) => p.records.map((r) => r.key));
const expected = () => (store.logs as Row[]).map((r) => `1:${r.txHash}:${r.logIndex}`);

beforeEach(() => serve([], 0n));

describe("export pages", () => {
  it("are the same bytes with or without parts when every block fits a page", async () => {
    serve([...logs(10n, 3), ...logs(11n, 4), ...logs(12n, 2)], 20n);
    const whole = await all(false, 5);
    expect(await all(true, 5)).toEqual(whole);
    // A full page drops its last block, which may be cut.
    expect(whole.map((p) => [p.fromBlock, p.toBlock, p.records.length])).toEqual([["0", "10", 3], ["11", "11", 4], ["12", "20", 2]]);
    for (const p of whole) {
      expect(Object.keys(p.next)).toEqual(["throughBlock"]);
      const { pageHash, ...body } = p;
      expect(pageHash).toBe(keccak256(toBytes(canonicalJson(body))));
    }
    expect(keys(whole)).toEqual(expected());
  });

  it("serve a block larger than a page in parts, each after the last log served", async () => {
    serve([...logs(10n, 3), ...logs(11n, 1_200), ...logs(13n, 2)], 14n);
    const pages = await all(true);
    expect(pages.map((p) => [p.after, p.next, p.fromBlock, p.toBlock, p.records.length])).toEqual([
      [null, { throughBlock: "10" }, "0", "10", 3],
      [{ throughBlock: "10" }, { throughBlock: "11", throughLogIndex: 499 }, "11", "11", 500],
      [{ throughBlock: "11", throughLogIndex: 499 }, { throughBlock: "11", throughLogIndex: 999 }, "11", "11", 500],
      [{ throughBlock: "11", throughLogIndex: 999 }, { throughBlock: "14" }, "11", "14", 202],
    ]);
    expect(keys(pages)).toEqual(expected());
    for (const p of pages) expect(p.records.length).toBeLessThanOrEqual(500);
    // Each part names its block's hash, which Convex checks over its own RPC.
    expect(pages[1]!.toBlockHash).toBe(H(11n));
  });

  it("end a part at the block's last log when the block is exactly one page", async () => {
    serve([...logs(11n, 500), ...logs(12n, 1)], 12n);
    const pages = await all(true);
    expect(pages.map((p) => [p.next, p.records.length])).toEqual([
      [{ throughBlock: "11", throughLogIndex: 499 }, 500],
      [{ throughBlock: "12" }, 1],
    ]);
    expect(keys(pages)).toEqual(expected());
  });

  it("serve such a block whole to a client that does not ask for parts", async () => {
    serve([...logs(10n, 3), ...logs(11n, 1_200), ...logs(13n, 2)], 14n);
    const pages = await all(false);
    expect(pages.map((p) => [p.next, p.records.length])).toEqual([
      [{ throughBlock: "10" }, 3],
      [{ throughBlock: "11" }, 1_200],
      [{ throughBlock: "14" }, 2],
    ]);
  });

  it("answer nothing once the cursor is at the servable block", async () => {
    serve(logs(11n, 2), 11n);
    expect(await buildExportPage(1, { throughBlock: "11" }, 500, true)).toBeNull();
  });
});
