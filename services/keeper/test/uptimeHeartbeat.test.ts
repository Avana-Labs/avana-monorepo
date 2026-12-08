// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The uptime heartbeat: one GET a minute at most, never two at once, and a failure logged without the URL, never thrown.

import { describe, expect, it } from "vitest";
import { parseHeartbeatUrl, uptimeHeartbeat } from "../src/uptimeHeartbeat.ts";

const URL_ = "https://uptime.betterstack.com/api/v1/heartbeat/s3cr3t-token";

describe("uptime heartbeat", () => {
  it("beats at most once per interval", async () => {
    const calls: { url: string; method: string | undefined }[] = [];
    let t = 1_700_000_000_000;
    const hb = uptimeHeartbeat(URL_, {
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method });
        return new Response("OK", { status: 200 });
      }) as typeof fetch,
      log: () => {},
      now: () => t,
    });
    await hb.beat();
    t += 30_000;
    await hb.beat();
    t += 30_000;
    await hb.beat();
    expect(calls).toEqual([
      { url: URL_, method: "GET" },
      { url: URL_, method: "GET" },
    ]);
  });

  it("never runs two beats at once", async () => {
    let release!: () => void;
    let calls = 0;
    const hb = uptimeHeartbeat(URL_, {
      fetch: (async () => {
        calls++;
        await new Promise<void>((r) => (release = r));
        return new Response(null, { status: 200 });
      }) as typeof fetch,
      log: () => {},
      minIntervalMs: 0,
    });
    const first = hb.beat();
    await hb.beat();
    release();
    await first;
    expect(calls).toBe(1);
  });

  it("logs a refusal or an error without the URL and never throws", async () => {
    const logs: Record<string, unknown>[] = [];
    let fail = false;
    const hb = uptimeHeartbeat(URL_, {
      fetch: (async (url: string) => {
        if (fail) throw new Error(`connect ECONNREFUSED ${url}`);
        return new Response("nope", { status: 503 });
      }) as typeof fetch,
      log: (r) => logs.push(r),
      minIntervalMs: 0,
    });
    await hb.beat();
    fail = true;
    await expect(hb.beat()).resolves.toBeUndefined();
    expect(logs).toEqual([
      { type: "keeper.uptimeHeartbeat", event: "refused", status: 503 },
      { type: "keeper.uptimeHeartbeat", event: "failed", error: "Error: connect ECONNREFUSED <heartbeat URL>" },
    ]);
    expect(JSON.stringify(logs)).not.toContain("s3cr3t");
  });

  it("accepts only an https URL and never repeats a bad one", () => {
    expect(parseHeartbeatUrl(`${URL_}\n`, "F")).toBe(URL_);
    expect(() => parseHeartbeatUrl(" \n", "F")).toThrow(/F is empty/);
    for (const bad of ["not a url s3cr3t", "http://uptime.example/s3cr3t"]) {
      let message = "";
      try {
        parseHeartbeatUrl(bad, "F");
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/^F /);
      expect(message).not.toContain("s3cr3t");
    }
  });
});
