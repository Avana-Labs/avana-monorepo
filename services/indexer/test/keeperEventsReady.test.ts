// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The keeper stream's readiness: a store with no Progress row (fresh or reindexing) is refused with 503, so the keeper
// discovers over RPC instead of reading "nothing new"; an idle answer names the indexed block so a stall shows.

import { beforeEach, describe, expect, it, vi } from "vitest";

const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
const state = vi.hoisted(() => ({ progress: [] as unknown[] }));
vi.mock("ponder:api", () => ({
  db: { select: () => ({ from: () => ({ where: async () => state.progress }) }) },
  publicClients: {
    chain31337: { getBlock: async ({ blockNumber }: { blockNumber?: bigint }) => ({ number: blockNumber ?? 5n, hash: H(Number(blockNumber ?? 5n)) }) },
  },
}));

import { buildKeeperEvents } from "../src/api/keeperEvents.ts";

describe("keeper stream readiness", () => {
  beforeEach(() => {
    state.progress = [];
  });

  it("serves nothing before the Progress row exists", async () => {
    expect(await buildKeeperEvents({ chainId: 31337, after: null, limit: 10 })).toBeNull();
  });

  it("answers idle with the indexed block once the cursor is at it", async () => {
    state.progress = [{ chainId: 31337, blockNumber: 10n }];
    expect(await buildKeeperEvents({ chainId: 31337, after: { block: 9n, hash: H(9) }, limit: 10 })).toEqual({ idle: true, indexedBlock: 9n });
  });

  it("maps no Progress row to 503 and idle to 204 with the indexed block header", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/api/index.ts", import.meta.url), "utf8");
    const start = src.indexOf('app.get("/keeper/v1/events"');
    const body = src.slice(start, src.indexOf("\n});", start));
    expect(body).toMatch(/if \(page === null\) return c\.json\([^)]*\}, 503\);/);
    expect(body).toMatch(/if \("idle" in page\) return c\.body\(null, 204, \{ \[KEEPER_STREAM_INDEXED_HEADER\]: page\.indexedBlock\.toString\(10\) \}\);/);
  });
});
