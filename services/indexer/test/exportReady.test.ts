// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The export's readiness: until the Progress source has written its row (the first block at the chain head after the
// indexer started), the pages and series routes answer 503 instead of 204, so a pull against a fresh or reindexing
// store fails visibly (`ExportUnavailable`) rather than importing nothing and reporting success.

import { beforeEach, describe, expect, it, vi } from "vitest";

const progress = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("ponder:api", () => ({
  db: { select: () => ({ from: () => ({ where: async () => progress.rows }) }) },
  publicClients: {},
}));

import { headReached } from "../src/api/exportPage.ts";

describe("export readiness", () => {
  beforeEach(() => {
    progress.rows = [];
  });

  it("is not reached before the Progress row exists", async () => {
    expect(await headReached(31337)).toBe(false);
  });

  it("is reached once the indexer has handled a block at the head", async () => {
    progress.rows = [{ chainId: 31337, blockNumber: 1910n, blockHash: "0x", blockTimestamp: 1n }];
    expect(await headReached(31337)).toBe(true);
  });

  it("answers 503 from the pages and series routes until then", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/api/index.ts", import.meta.url), "utf8");
    for (const route of ["/export/v1/pages", "/export/v1/series"]) {
      const body = src.slice(src.indexOf(`app.get("${route}"`), src.indexOf("});", src.indexOf(`app.get("${route}"`)));
      expect(body, route).toMatch(/if \(!\(await headReached\(Number\(chainId\)\)\)\) return c\.json\([^)]*\}, 503\);/);
      expect(body.indexOf("headReached"), route).toBeLessThan(body.indexOf("204"));
    }
  });
});
