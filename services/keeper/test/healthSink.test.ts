// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Health reports to Convex: the bots' health reads are noted, the report carries the accounts below 2 with the block,
// the signature is the HMAC of `<timestamp>.<body>`, and a failing post is logged, never thrown.

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Chain } from "@avana/liquidator/bot";
import { HEALTH_REPORT_PAGE, HealthBook, healthPoster, healthReportBodies, recordingChain, signHealthReport } from "../src/healthSink.ts";

const WAD = 10n ** 18n;
const SPOKE = `0x${"A".repeat(40)}` as const;
const P1 = `0x${"1".repeat(40)}` as const;
const P2 = `0x${"2".repeat(40)}` as const;

describe("health sink", () => {
  it("notes getUserAccountData answers and passes other reads through", async () => {
    const book = new HealthBook();
    const chain = {
      read: async (call: { functionName: string; args?: readonly unknown[] }) => (call.functionName === "getUserAccountData" ? { healthFactor: call.args![0] === P1 ? (15n * WAD) / 10n : 3n * WAD } : 42n),
    } as unknown as Chain;
    const watched = recordingChain(chain, book);
    await watched.read({ address: SPOKE, abi: [], functionName: "getUserAccountData", args: [P1] });
    await watched.read({ address: SPOKE, abi: [], functionName: "getUserAccountData", args: [P2] });
    expect(await watched.read({ address: SPOKE, abi: [], functionName: "decimals" })).toBe(42n);
    const readings = book.take();
    expect(readings).toHaveLength(2);
    expect(book.take()).toEqual([]);
    expect(healthReportBodies(8453, 123n, readings).map((body) => JSON.parse(body))).toEqual([
      {
        chainId: 8453,
        block: "123",
        accounts: [{ spoke: SPOKE.toLowerCase(), proxy: P1, healthFactorWad: "1500000000000000000" }],
      },
    ]);
  });

  it("sends a long report in pages whose ranges meet, and keeps going past a refused one", async () => {
    const count = 2 * HEALTH_REPORT_PAGE + 5;
    // Read in no order: the pages are sorted.
    const readings = Array.from({ length: count }, (_, i) => ({ spoke: SPOKE, proxy: `0x${((i * 7) % count).toString(16).padStart(40, "0")}`, healthFactor: WAD }));
    const pages: { accounts: { spoke: string; proxy: string }[]; range: { after?: string; through?: string } }[] = [];
    const logs: Record<string, unknown>[] = [];
    let t = 1_700_000_000_000;
    const poster = healthPoster(
      { url: "https://example.convex.site/keeper/v1/health", secret: "s" },
      {
        fetch: (async (_url: string, init: RequestInit) => {
          pages.push(JSON.parse(String(init.body)));
          return new Response("{}", { status: pages.length === 2 ? 500 : 200 });
        }) as unknown as typeof fetch,
        log: (r) => void logs.push(r),
        now: () => t,
      },
    );
    await poster.post(1, 9n, readings);
    expect(pages.map((p) => p.accounts.length)).toEqual([HEALTH_REPORT_PAGE, HEALTH_REPORT_PAGE, 5]);
    expect(new Set(pages.flatMap((p) => p.accounts.map((a) => a.proxy))).size).toBe(count);
    expect(pages[0]!.range.after).toBeUndefined();
    expect(pages[1]!.range.after).toBe(pages[0]!.range.through);
    expect(pages[2]!.range.after).toBe(pages[1]!.range.through);
    expect(pages[2]!.range.through).toBeUndefined();
    expect(logs.map((l) => l.event)).toEqual(["refused"]);
    // A page was refused, so the same report goes again at the next interval, not at the heartbeat.
    t += 30_000;
    await poster.post(1, 10n, readings);
    expect(pages).toHaveLength(6);
  });

  it("signs the timestamp and the body and posts them once per interval", async () => {
    const calls: { url: string; headers: Headers; body: string }[] = [];
    let t = 1_700_000_000_000;
    const poster = healthPoster(
      { url: "https://example.convex.site/keeper/v1/health", secret: "k33per" },
      {
        fetch: (async (url: string, init: RequestInit) => {
          calls.push({ url, headers: new Headers(init.headers), body: String(init.body) });
          return new Response("{}", { status: 200 });
        }) as unknown as typeof fetch,
        log: () => {},
        now: () => t,
      },
    );
    await poster.post(1, 9n, [{ spoke: SPOKE, proxy: P1, healthFactor: WAD }]);
    await poster.post(1, 10n, []);
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c!.headers.get("x-avana-timestamp")).toBe("1700000000");
    expect(c!.headers.get("x-avana-signature")).toBe(createHmac("sha256", "k33per").update(`1700000000.${c!.body}`).digest("hex"));
    expect(signHealthReport("k33per", "1700000000", c!.body)).toBe(c!.headers.get("x-avana-signature"));
    t += 30_000;
    await poster.post(1, 11n, []);
    expect(calls).toHaveLength(2);
  });

  it("skips an unchanged report until the heartbeat", async () => {
    let posts = 0;
    let t = 1_700_000_000_000;
    const poster = healthPoster(
      { url: "https://example.convex.site/keeper/v1/health", secret: "s" },
      {
        fetch: (async () => {
          posts++;
          return new Response("{}", { status: 200 });
        }) as unknown as typeof fetch,
        log: () => {},
        now: () => t,
      },
    );
    const reading = [{ spoke: SPOKE, proxy: P1, healthFactor: WAD }];
    await poster.post(1, 1n, reading);
    t += 60_000;
    await poster.post(1, 2n, reading);
    expect(posts).toBe(1);
    t += 60_000;
    await poster.post(1, 3n, [{ spoke: SPOKE, proxy: P1, healthFactor: WAD / 2n }]);
    expect(posts).toBe(2);
    t += 10 * 60_000;
    await poster.post(1, 4n, [{ spoke: SPOKE, proxy: P1, healthFactor: WAD / 2n }]);
    expect(posts).toBe(3);
  });

  it("logs a failed or refused post and resolves", async () => {
    const logs: Record<string, unknown>[] = [];
    let n = 0;
    const poster = healthPoster(
      { url: "https://example.convex.site/keeper/v1/health", secret: "s" },
      {
        fetch: (async () => {
          if (n++ === 0) throw new Error("down");
          return new Response("bad signature", { status: 401 });
        }) as unknown as typeof fetch,
        log: (r) => void logs.push(r),
        minIntervalMs: 0,
      },
    );
    await expect(poster.post(1, 1n, [])).resolves.toBeUndefined();
    await expect(poster.post(1, 2n, [])).resolves.toBeUndefined();
    expect(logs.map((l) => l.event)).toEqual(["failed", "refused"]);
  });
});
