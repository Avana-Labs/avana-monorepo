// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Convex uploads a public read's file only when what it says changed; the small index goes out after every sample.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.*s");
const INDEX = "edge/deployments-explorers.json";
let uploads: { path: string; body: { value: unknown; at: number; also?: Record<string, unknown>; files?: Record<string, number> } }[];
let refuse: string | null;

beforeEach(() => {
  uploads = [];
  refuse = null;
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_store_secret");
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const path = new URL(url).searchParams.get("pathname")!;
    if (path === refuse) return new Response("busy", { status: 503 });
    uploads.push({ path, body: JSON.parse(init.body) });
    return new Response("{}");
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const gas = { chainId: 1, baseFeeWei: "1", priorityFeeWei: "1", blockNumber: "1", blockTime: 1 };

it("uploads every file once, then only the index while nothing changes, then only the file that changed", async () => {
  const t = convexTest(schema, modules);
  const publish = async (changed: boolean) => {
    uploads = [];
    await t.action(internal.edgeSnapshot.publish, { chainId: 1, changed });
    return uploads.map((u) => u.path).sort();
  };
  await t.mutation(internal.ingest.sampler.storeGas, { ...gas, nativeUsd8: "300000000000" });
  const first = await publish(true);
  expect(first).toHaveLength(9);
  const index = uploads.find((u) => u.path === INDEX)!.body;
  expect(Object.keys(index.files!).sort()).toEqual(first.filter((p) => p !== INDEX));
  expect(Object.keys(index.also!)).toContain("edge/prices-getPriceStatus.json");

  expect(await publish(false)).toEqual([INDEX]);
  // A later sample with the same prices moves their time, not their file.
  await t.mutation(internal.ingest.sampler.storeGas, { ...gas, blockNumber: "2", nativeUsd8: "300000000000" });
  expect(await publish(true)).toEqual([INDEX]);
  await t.mutation(internal.ingest.sampler.storeGas, { ...gas, blockNumber: "3", nativeUsd8: "310000000000" });
  expect(await publish(true)).toEqual([INDEX, "edge/prices-getPriceSnapshot.json"].sort());
});

it("tries a file that was refused again at the next sample", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const t = convexTest(schema, modules);
  refuse = "edge/loop-markets.json";
  await t.action(internal.edgeSnapshot.publish, { chainId: 1, changed: true });
  expect(uploads.map((u) => u.path)).not.toContain(refuse);
  refuse = null;
  uploads = [];
  await t.action(internal.edgeSnapshot.publish, { chainId: 1, changed: false });
  expect(uploads.map((u) => u.path).sort()).toEqual([INDEX, "edge/loop-markets.json"].sort());
});
