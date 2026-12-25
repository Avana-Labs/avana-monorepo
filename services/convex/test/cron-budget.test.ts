// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The scheduled workload is a fixed cost paid whether anyone uses the app or not. This pins the runs per day of every
// cron for a two-chain deployment: adding a cron or shortening an interval fails here until the budget is raised on
// purpose, with the reason next to it.

import { afterEach, describe, expect, test, vi } from "vitest";

type Schedule =
  | { type: "interval"; seconds?: number; minutes?: number; hours?: number }
  | { type: "cron"; cron: string }
  | { type: "daily" | "hourly" | "weekly" | "monthly" };

/** Runs per day of one schedule. */
function runsPerDay(s: Schedule): number {
  switch (s.type) {
    case "interval": {
      const seconds = (s.seconds ?? 0) + (s.minutes ?? 0) * 60 + (s.hours ?? 0) * 3600;
      return 86_400 / seconds;
    }
    case "cron": {
      const [minute, hour] = s.cron.split(/\s+/);
      const count = (field: string | undefined, all: number) => (field === "*" ? all : field!.split(",").length);
      return count(minute, 60) * count(hour, 24);
    }
    case "hourly":
      return 24;
    case "daily":
      return 1;
    default:
      return 1 / 7;
  }
}

afterEach(() => {
  delete process.env.AVANA_CHAIN_IDS;
  vi.resetModules();
});

async function cronsFor(chainIds: string | undefined): Promise<Record<string, { schedule: Schedule }>> {
  if (chainIds === undefined) delete process.env.AVANA_CHAIN_IDS;
  else process.env.AVANA_CHAIN_IDS = chainIds;
  vi.resetModules();
  return (await import("../convex/crons.ts")).default.crons as Record<string, { schedule: Schedule }>;
}

describe("cron budget", () => {
  test("a development deployment schedules nothing", async () => {
    expect(Object.keys(await cronsFor(undefined))).toEqual([]);
  });

  test("two chains stay within the reviewed runs per day", async () => {
    const crons = await cronsFor("1,8453");
    const perJob = Object.fromEntries(Object.entries(crons).map(([name, c]) => [name, runsPerDay(c.schedule)]));
    const total = Object.values(perJob).reduce((a, b) => a + b, 0);
    const perChain =
      288 + // current-value sampler, every 5 minutes
      480 + // export pull, every 3 minutes
      24; // Merkl incentives, hourly
    const fixed =
      288 + // intent tracker wake, every 5 minutes
      24 + // market risk scores, hourly
      1 + // liquidation and revenue rollups
      1 + // expired SIWE sessions
      144 + // token prices, every 10 minutes
      1 + // daily token-price close
      24 + // FX, hourly
      24 + // Ask AI DefiLlama pools, hourly
      48 + // Ask AI Aave markets, twice an hour
      24 + // stray Ask AI uploads sweep, hourly
      144 + // rate-change notifications, every 10 minutes
      144 + // Ask AI check-ins, every 10 minutes
      1440 + // Ask AI messages that lost their start, every minute: one indexed read of an empty range when none did
      1 + // rewards-ready sweep
      1 + // notification retention prune
      1 / 7; // team weekly report email
    // The weekly job is a fraction of a run a day, so the sum is compared to float precision.
    expect(total).toBeCloseTo(2 * perChain + fixed, 9);
  });
});
