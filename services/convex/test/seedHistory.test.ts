// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Made-up testnet history (convex/lib/seedHistory.ts): the chain allowlist, buckets only before the first real sample,
// a join without a step, bounded walks that keep each scope's identities, the same buckets for the same scope key, and
// pools joined to their real fees only.

import { describe, expect, it } from "vitest";
import { fixtureHubAsset, fixtureMarkets, fixtureSlices } from "@avana/services-common/fixtures";
import { supplyRateRay, utilizationBps } from "@avana/services-common/views";
import {
  RATE_MOVE_BPS,
  SEED_DAYS,
  SUPPLY_WALK,
  activeFrom,
  ease,
  poolJoin,
  seedHubAsset,
  seedMarket,
  seedPool,
  seedRefusal,
  seedSlice,
  seedWindow,
  walk,
} from "../convex/lib/seedHistory.ts";

const H = 3_600;
const D = 86_400;
/** 2026-12-04T00:00Z. */
const DAY0 = 1_796_342_400;
const NOW = DAY0 + 5 * H + 1_234;
/** The scope's first real hourly sample, and its day. */
const FIRST_HOUR = DAY0 + 2 * H;
const window = seedWindow({ hour: FIRST_HOUR, day: DAY0 }, 0, NOW);

/** |value − join| / join. */
const rel = (value: string | undefined, join: string | undefined) => Math.abs(Number(BigInt(value ?? "0") - BigInt(join ?? "0"))) / Number(BigInt(join ?? "0"));

const HUB_KEY = `11155111:${fixtureHubAsset.hub}:${fixtureHubAsset.assetId}`;
const a = fixtureHubAsset;
/** The Hub asset's first real sample, as the indexer writes it. */
const hubJoin = {
  priceUsd8: a.priceUsd8,
  added: a.added,
  addedShares: a.addedShares,
  drawn: a.drawn,
  premium: a.premium,
  owed: a.owed,
  liquidity: a.liquidity,
  deficit: a.deficit,
  accruedFees: a.accruedFees,
  drawnIndexRay: a.drawnIndexRay,
  drawnRateRay: a.drawnRateRay,
  supplyRateRay: a.supplyRateRay,
  utilizationBps: String(a.utilizationBps),
};
const hubInput = { scopeKey: HUB_KEY, join: hubJoin, rateCurve: a.rateCurve, liquidityFeeBps: a.liquidityFeeBps, window };

describe("chain allowlist", () => {
  const sepolia = { chainSlug: "sepolia", explorerUrl: "https://sepolia.etherscan.io" };

  it("allows Ethereum Sepolia with Sepolia's deployments row", () => {
    expect(seedRefusal(11_155_111, sepolia)).toBeNull();
    expect(seedRefusal(11_155_111, { chainSlug: "sepolia", explorerUrl: "" })).toBeNull();
  });

  it("refuses every mainnet by name", () => {
    for (const chainId of [1, 8453, 42161, 10, 137]) expect(seedRefusal(chainId, sepolia)).toMatch(/mainnet/);
    expect(seedRefusal(1, sepolia)).toMatch(/Ethereum mainnet/);
  });

  it("refuses any other chain, a missing row and a row that is not Sepolia's", () => {
    for (const chainId of [0, 31337, 84532, 17000, 11_155_112]) expect(seedRefusal(chainId, sepolia)).toMatch(/not Ethereum Sepolia/);
    expect(seedRefusal(11_155_111, null)).toMatch(/no deployments row/);
    expect(seedRefusal(11_155_111, { chainSlug: "ethereum", explorerUrl: "https://etherscan.io" })).toMatch(/not "sepolia"/);
    expect(seedRefusal(11_155_111, { chainSlug: "sepolia", explorerUrl: "https://etherscan.io" })).toMatch(/not a Sepolia explorer/);
  });
});

describe("where a scope joins", () => {
  const at = (bucketStart: number, owed: string) => ({ bucketStart, values: { owed } });
  it("joins where today's amount began, or at the first sample when nothing is there today", () => {
    const rows = [at(0, "0"), at(1, "100"), at(2, "0"), at(3, "60"), at(4, "90")];
    expect(activeFrom(rows, "owed", 100n)?.bucketStart).toBe(3);
    expect(activeFrom(rows, "owed", 1_000n)).toBeNull();
    expect(activeFrom(rows, "owed", 0n)?.bucketStart).toBe(0);
    expect(activeFrom([], "owed", 5n)).toBeNull();
  });
});

describe("window", () => {
  it("stops each resolution strictly before the scope's first real bucket", () => {
    expect(window).toEqual({ anchorTime: FIRST_HOUR, hourFrom: DAY0 - 10 * D + 5 * H, hourCutoff: FIRST_HOUR, dayFrom: DAY0 - 90 * D, dayCutoff: DAY0 });
  });

  it("without a real sample, stops where the chain's real samples start, never after now", () => {
    expect(seedWindow({ hour: null, day: null }, DAY0 + 3 * H + 17, NOW)).toMatchObject({ anchorTime: DAY0 + 3 * H, hourCutoff: DAY0 + 3 * H, dayCutoff: DAY0 });
    expect(seedWindow({ hour: null, day: null }, NOW + 10 * D, NOW)).toMatchObject({ anchorTime: DAY0 + 5 * H, hourCutoff: DAY0 + 5 * H, dayCutoff: DAY0 });
  });

  it("writes nothing for a scope whose real samples already cover the window", () => {
    const old = seedWindow({ hour: DAY0 - 100 * D, day: DAY0 - 100 * D }, 0, NOW);
    expect(seedHubAsset({ ...hubInput, window: old })).toEqual([]);
  });
});

describe("walk", () => {
  it("starts at the join, stays within its bound and repeats for the same seed", () => {
    const path = walk("11155111:1:1:supply", 5_000, SUPPLY_WALK);
    expect(path[0]).toBe(0);
    for (const x of path) expect(Math.abs(x)).toBeLessThanOrEqual(SUPPLY_WALK.bound);
    expect(walk("11155111:1:1:supply", 5_000, SUPPLY_WALK)).toEqual(path);
    expect(walk("11155111:1:2:supply", 5_000, SUPPLY_WALK)).not.toEqual(path);
  });

  it("eases a deviation in over the hours before the join", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBeLessThan(2e-4);
    expect(ease(96)).toBe(1);
    expect(ease(10_000)).toBe(1);
  });
});

describe("Hub asset", () => {
  const buckets = seedHubAsset(hubInput);
  const hours = buckets.filter((b) => b.resolution === "hour");
  const days = buckets.filter((b) => b.resolution === "day");

  it("writes 90 days of daily and 10 days of hourly buckets, all before the first real sample", () => {
    expect(days).toHaveLength(SEED_DAYS);
    expect(days[0]!.bucketStart).toBe(DAY0 - 90 * D);
    expect(days.at(-1)!.bucketStart).toBe(DAY0 - D);
    expect(hours).toHaveLength((FIRST_HOUR - (DAY0 - 10 * D + 5 * H)) / H);
    expect(hours[0]!.bucketStart).toBe(DAY0 - 10 * D + 5 * H);
    expect(hours.at(-1)!.bucketStart).toBe(FIRST_HOUR - H);
    for (const b of hours) expect(b.bucketStart).toBeLessThan(FIRST_HOUR);
    for (const b of days) expect(b.bucketStart).toBeLessThan(DAY0);
    expect(new Set(buckets.map((b) => `${b.resolution}:${b.bucketStart}`)).size).toBe(buckets.length);
  });

  it("joins the first real sample without a step", () => {
    const last = hours.at(-1)!.values;
    for (const metric of ["added", "owed", "drawn", "liquidity", "addedShares"]) expect(rel(last[metric], hubJoin[metric as keyof typeof hubJoin])).toBeLessThan(1e-4);
    expect(Math.abs(Number(last.utilizationBps) - a.utilizationBps)).toBeLessThanOrEqual(1);
    expect(rel(last.drawnRateRay, hubJoin.drawnRateRay)).toBeLessThan(1e-6);
    // The last daily bucket is 26 hours before the join: its deviation is eased to at most ease(26) of the bound.
    expect(rel(days.at(-1)!.values.added, hubJoin.added)).toBeLessThanOrEqual(ease(26) * SUPPLY_WALK.bound + 1e-9);
  });

  it("stays within its bounds and keeps the Hub's identities", () => {
    for (const { values: x } of buckets) {
      const added = BigInt(x.added!);
      const owed = BigInt(x.owed!);
      expect(rel(x.added, hubJoin.added)).toBeLessThanOrEqual(0.2 + 1e-9);
      expect(rel(x.owed, hubJoin.owed)).toBeLessThanOrEqual(0.44 + 1e-9);
      expect(owed).toBeLessThanOrEqual(added);
      expect(BigInt(x.drawn!) + BigInt(x.premium!)).toBe(owed);
      expect(Number(x.utilizationBps)).toBe(utilizationBps(owed, added));
      expect(BigInt(x.supplyRateRay!)).toBe(supplyRateRay(BigInt(x.drawnRateRay!), owed, added, a.liquidityFeeBps));
      expect(Math.abs(Number(BigInt(x.drawnRateRay!) - BigInt(hubJoin.drawnRateRay)) / 1e23)).toBeLessThanOrEqual(RATE_MOVE_BPS);
      expect([x.priceUsd8, x.drawnIndexRay, x.deficit, x.accruedFees]).toEqual([hubJoin.priceUsd8, hubJoin.drawnIndexRay, hubJoin.deficit, hubJoin.accruedFees]);
      for (const value of Object.values(x)) expect(BigInt(value) >= 0n).toBe(true);
    }
  });

  it("gives the same buckets for the same scope key and other buckets for another", () => {
    expect(seedHubAsset(hubInput)).toEqual(buckets);
    expect(seedHubAsset({ ...hubInput, scopeKey: `11155111:${a.hub}:2` })).not.toEqual(buckets);
  });

  it("keeps what is zero at the join at zero", () => {
    const idle = { ...hubJoin, drawn: "0", premium: "0", owed: "0", liquidity: a.added, supplyRateRay: "0", utilizationBps: "0" };
    for (const { values: x } of seedHubAsset({ ...hubInput, join: idle })) {
      expect([x.owed, x.drawn, x.premium, x.utilizationBps, x.supplyRateRay]).toEqual(["0", "0", "0", "0", "0"]);
      expect(x.drawnRateRay).toBe(hubJoin.drawnRateRay);
      expect(x.liquidity).toBe(x.added);
    }
  });
});

describe("Spoke slice", () => {
  it("moves with its Hub asset, so its owed stays its share of the Hub's", () => {
    const hub = seedHubAsset(hubInput);
    const s = fixtureSlices[2]!;
    const join = { added: s.added, addedShares: s.addedShares, owed: s.owed, drawnShares: s.drawnShares, premiumShares: s.premiumShares, deficit: s.deficit, addCap: s.addCap, drawCap: s.drawCap };
    const slice = seedSlice({ hubKey: HUB_KEY, hubJoin, join, window });
    expect(slice.map((b) => `${b.resolution}:${b.bucketStart}`)).toEqual(hub.map((b) => `${b.resolution}:${b.bucketStart}`));
    const share = Number(BigInt(s.owed)) / Number(BigInt(hubJoin.owed));
    slice.forEach((b, i) => {
      const owed = BigInt(b.values.owed!);
      const hubOwed = BigInt(hub[i]!.values.owed!);
      expect(owed).toBeLessThanOrEqual(hubOwed);
      expect(Number(owed) / Number(hubOwed)).toBeCloseTo(share, 6);
      expect([b.values.added, b.values.drawCap, b.values.addCap]).toEqual(["0", s.drawCap, s.addCap]);
    });
    expect(rel(slice.at(-1)!.values.owed, s.owed)).toBeLessThan(1e-4);
  });
});

describe("market", () => {
  const m = fixtureMarkets[0]!;
  const join = { suppliedUnits: m.suppliedUnits, acceptedPrice: m.acceptedPrice, suppliedUsd8: m.suppliedUsd8, debtUsd8: (BigInt(m.suppliedUsd8) / 2n).toString(), borrowers: "3" };
  const input = { scopeKey: "11155111:1:1", join, collateralFactorBps: m.collateralFactorBps, window };

  it("keeps debt below collateral and the collateral factor, within its bounds, joining without a step", () => {
    const out = seedMarket(input);
    for (const { values: x } of out) {
      const supplied = BigInt(x.suppliedUsd8!);
      const debt = BigInt(x.debtUsd8!);
      expect(debt).toBeLessThanOrEqual(supplied);
      expect(Number(debt) / Number(supplied)).toBeLessThanOrEqual((m.collateralFactorBps / 10_000) * 0.95 + 1e-9);
      expect(rel(x.suppliedUsd8, join.suppliedUsd8)).toBeLessThanOrEqual(0.2 + 1e-9);
      expect(rel(x.suppliedUnits, join.suppliedUnits)).toBeLessThanOrEqual(0.2 + 1e-9);
      expect([x.acceptedPrice, x.borrowers]).toEqual([join.acceptedPrice, "3"]);
    }
    const last = out.at(-1)!.values;
    expect(rel(last.suppliedUsd8, join.suppliedUsd8)).toBeLessThan(1e-4);
    expect(rel(last.debtUsd8, join.debtUsd8)).toBeLessThan(1e-4);
  });

  it("keeps an empty market empty", () => {
    const empty = { ...join, suppliedUnits: "0", suppliedUsd8: "0", debtUsd8: "0", borrowers: "0" };
    for (const { values: x } of seedMarket({ ...input, join: empty })) expect([x.suppliedUnits, x.suppliedUsd8, x.debtUsd8, x.borrowers]).toEqual(["0", "0", "0", "0"]);
  });
});

describe("pool", () => {
  const Q96 = "79228162514264337593543950336";
  const bucket = (fees0: string, extra: Record<string, string> = {}) => ({ fees0, fees1: "0", volume0: (BigInt(fees0) * 1_000n).toString(), volume1: "0", ...extra });

  it("joins only a pool whose first real day has a price and fees", () => {
    expect(poolJoin(new Map(), NOW)).toBeNull();
    expect(poolJoin(new Map([[FIRST_HOUR, bucket("100")]]), NOW)).toBeNull();
    expect(poolJoin(new Map([[FIRST_HOUR, bucket("0", { sqrtPriceX96: Q96, liquidity: "1000000" })]]), NOW)).toBeNull();
  });

  it("seeds fees around the first real day's level at its first price, a day being the sum of its hours", () => {
    // 600 of fees in the 4 hours the pool's real samples cover by now: 150 an hour.
    const first = new Map([
      [FIRST_HOUR, bucket("300", { sqrtPriceX96: Q96, liquidity: "1000000", tick: "0" })],
      [FIRST_HOUR + 2 * H, bucket("300")],
    ]);
    const join = poolJoin(first, NOW)!;
    expect(join).toMatchObject({ sqrtPriceX96: Q96, liquidity: "1000000", tick: "0", feesPerHour: [150, 0], volumePerFee: [1_000, 0] });
    const out = seedPool({ scopeKey: "11155111:0x00000000000000000000000000000000000000aa", join, window });
    const hours = out.filter((b) => b.resolution === "hour");
    for (const { values: x } of hours) {
      expect(Number(x.fees0)).toBeGreaterThanOrEqual(75);
      expect(Number(x.fees0)).toBeLessThanOrEqual(225);
      expect(BigInt(x.volume0!)).toBe(BigInt(x.fees0!) * 1_000n);
      expect([x.fees1, x.volume1, x.sqrtPriceX96, x.liquidity, x.tick, x.tickHigh, x.tickLow, x.swaps]).toEqual(["0", "0", Q96, "1000000", "0", "0", "0", "1"]);
    }
    for (const b of out) expect(b.bucketStart).toBeLessThan(b.resolution === "hour" ? FIRST_HOUR : DAY0);
    const yesterday = out.find((b) => b.resolution === "day" && b.bucketStart === DAY0 - D)!;
    const sum = hours.filter((b) => b.bucketStart >= DAY0 - D && b.bucketStart < DAY0).reduce((acc, b) => acc + BigInt(b.values.fees0!), 0n);
    expect(BigInt(yesterday.values.fees0!)).toBe(sum);
    expect(yesterday.values.swaps).toBe("24");
    expect(seedPool({ scopeKey: "11155111:0x00000000000000000000000000000000000000aa", join, window })).toEqual(out);
  });
});
