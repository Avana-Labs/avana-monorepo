// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The feed mirror: when a feed gets a report (deviation, heartbeat), how a report is signed (two oracles, recoverable),
// the mirror file's checks, and a pass over fake chains that updates only the stale feed.

import { describe, expect, it } from "vitest";
import { type Address, type Hex, decodeAbiParameters, encodeAbiParameters, keccak256, recoverAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { FeedMirror, type MirroredFeed, SOURCE_MAX_AGE_SECONDS, type TransmitArgs, loadMirrorFeeds, mirrorAlerts, reportArgs, updateReason } from "../src/feedMirror.ts";

const C = { deviationBps: 50, heartbeatSeconds: 3_600 };
const keys: Hex[] = [1, 2, 3, 4].map((n) => `0x${n.toString(16).padStart(64, "0")}` as Hex);
const oracles = keys.map((k) => privateKeyToAccount(k));
const signers = oracles.map((a) => (hash: Hex) => a.sign({ hash }));
const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;

describe("updateReason", () => {
  it("updates on 0.5 % deviation or more, and after the heartbeat", () => {
    const now = 10_000n;
    expect(updateReason({ answer: 100_000_000n, updatedAt: now }, 100_400_000n, now, C)).toBeNull();
    expect(updateReason({ answer: 100_000_000n, updatedAt: now }, 100_500_000n, now, C)).toMatch(/deviation/);
    expect(updateReason({ answer: 100_000_000n, updatedAt: now }, 99_500_000n, now, C)).toMatch(/deviation/);
    expect(updateReason({ answer: 100_000_000n, updatedAt: now }, 99_600_000n, now, C)).toBeNull();
    expect(updateReason({ answer: 100_000_000n, updatedAt: now - 3_599n }, 100_000_000n, now, C)).toBeNull();
    expect(updateReason({ answer: 100_000_000n, updatedAt: now - 3_600n }, 100_000_000n, now, C)).toMatch(/heartbeat/);
  });

  it("writes a feed with no answer, and never writes a source with no price", () => {
    expect(updateReason({ answer: 0n, updatedAt: 0n }, 1n, 5n, C)).toBe("no answer yet");
    expect(updateReason({ answer: 1n, updatedAt: 0n }, 0n, 5n, C)).toBeNull();
  });
});

describe("reportArgs", () => {
  it("builds the OCR2 report of three equal observations, signed by oracles 0 and 1 over the report and context", async () => {
    const digest = `0x${"ab".repeat(32)}` as Hex;
    const [ctx, report, rs, ss, rawVs] = await reportArgs(digest, 7, 1_700_000_000, 123_45678900n, signers);
    expect(ctx[0]).toBe(digest);
    expect(BigInt(ctx[1])).toBe(8n * 256n + 1n);
    const [ts, , obs] = decodeAbiParameters([{ type: "uint32" }, { type: "bytes32" }, { type: "int192[]" }, { type: "int192" }], report);
    expect([ts, obs]).toEqual([1_700_000_000, [123_45678900n, 123_45678900n, 123_45678900n]]);
    const h = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32[3]" }], [keccak256(report), ctx]));
    expect(rs.length).toBe(2);
    for (let i = 0; i < 2; i++) {
      const v = Number((BigInt(rawVs) >> BigInt(248 - 8 * i)) & 0xffn);
      const signer = await recoverAddress({ hash: h, signature: { r: rs[i]!, s: ss[i]!, yParity: v } });
      expect(signer).toBe(oracles[i]!.address);
    }
  });

  it("needs two signers", async () => {
    await expect(reportArgs(`0x${"00".repeat(32)}`, 0, 1, 1n, signers.slice(0, 1))).rejects.toThrow(/2 signatures/);
  });
});

describe("loadMirrorFeeds", () => {
  const read = (feeds: unknown) => () => JSON.stringify(feeds);
  it("reads a mirror file and refuses an empty or malformed one", () => {
    const ok = [{ name: "USDT primary", aggregator: A(1), source: { kind: "aaveOracle", oracle: A(2), asset: A(3) } }];
    expect(loadMirrorFeeds("m.json", read(ok))).toHaveLength(1);
    expect(() => loadMirrorFeeds("m.json", read([]))).toThrow(/no feeds/);
    expect(() => loadMirrorFeeds("m.json", read([{ ...ok[0], aggregator: "0x12" }]))).toThrow(/bad aggregator/);
    expect(() => loadMirrorFeeds("m.json", read([{ ...ok[0], source: { kind: "x" } }]))).toThrow(/unknown source/);
  });
});

describe("FeedMirror", () => {
  const feeds: MirroredFeed[] = [
    { name: "USDT primary", aggregator: A(0x10), source: { kind: "aaveOracle", oracle: A(0xa0), asset: A(0xa1) } },
    { name: "WETH alternate", aggregator: A(0x11), source: { kind: "feed", address: A(0xf0) } },
  ];
  const now = 1_800_000_000n;
  const rounds: Record<string, { answer: bigint; updatedAt: bigint }> = {
    [A(0x10)]: { answer: 99_000_000n, updatedAt: now - 10n },
    [A(0x11)]: { answer: 300_000_000_000n, updatedAt: now - 10n },
    [A(0xf0)]: { answer: 300_100_000_000n, updatedAt: now - 10n },
  };
  const chain = {
    getBlock: async () => ({ timestamp: now }),
    readContract: async ({ address, functionName }: { address: Address; functionName: string }) => {
      if (functionName === "latestConfigDigestAndEpoch") return [false, `0x${"cd".repeat(32)}`, 3];
      const r = rounds[address]!;
      return [1n, r.answer, r.updatedAt, r.updatedAt, 1n];
    },
  };
  const source = { readContract: async ({ functionName, args }: { functionName: string; args: [string[]] }) => (asked.push([functionName, args]), args[0].map(() => 100_000_000n)) };
  const asked: unknown[] = [];

  it("sends a report only to the feed off its source, and once per interval", async () => {
    const sent: { aggregator: Address; args: TransmitArgs }[] = [];
    const mirror = new FeedMirror(
      { feeds, ...C, intervalMs: 60_000 },
      { chain: chain as never, source: source as never, signers, send: async (aggregator, args) => (sent.push({ aggregator, args }), "0x01"), log: () => {} },
    );
    const out = await mirror.step(1_000_000);
    expect(out.map((o) => o.kind)).toEqual(["updated", "current"]);
    expect(sent.map((s) => s.aggregator)).toEqual([A(0x10)]);
    const [, , obs] = decodeAbiParameters([{ type: "uint32" }, { type: "bytes32" }, { type: "int192[]" }, { type: "int192" }], sent[0]!.args[1]);
    expect(obs[0]).toBe(100_000_000n);
    expect(await mirror.step(1_030_000)).toEqual([]);
  });

  // COST BUDGET: after the first pass, a pass reads no aggregator of ours, only the sources.
  it("reads each aggregator of ours once, then knows its answer from its own reports", async () => {
    const reads: string[] = [];
    const counting = { ...chain, readContract: async (call: { address: Address; functionName: string }) => (reads.push(`${call.functionName}:${call.address}`), chain.readContract(call)) };
    const sent: Address[] = [];
    const mirror = new FeedMirror({ feeds, ...C, intervalMs: 0 }, { chain: counting as never, source: source as never, signers, send: async (aggregator) => (sent.push(aggregator), "0x01"), log: () => {} });
    expect((await mirror.step(1)).map((o) => o.kind)).toEqual(["updated", "current"]);
    const first = reads.filter((r) => r.startsWith("latestRoundData:") && (r.endsWith(A(0x10)) || r.endsWith(A(0x11))));
    expect(first).toHaveLength(2);
    reads.length = 0;
    // The feed it updated is current now: its answer is the one it sent.
    for (let pass = 2; pass < 14; pass++) expect((await mirror.step(pass)).map((o) => o.kind)).toEqual(["current", "current"]);
    expect(reads.filter((r) => r.endsWith(A(0x10)) || r.endsWith(A(0x11)))).toEqual([]);
    expect(sent).toEqual([A(0x10)]);
  });

  it("reads the feed sources on the batched client when there is one", async () => {
    const onFeeds: string[] = [];
    const feedsClient = { readContract: async (call: { address: Address; functionName: string }) => (onFeeds.push(call.address), chain.readContract(call)) };
    const mirror = new FeedMirror({ feeds, ...C, intervalMs: 0 }, { chain: chain as never, source: source as never, feeds: feedsClient as never, signers, send: async () => "0x01", log: () => {} });
    await mirror.step(1);
    expect(onFeeds).toEqual([A(0xf0)]);
  });

  it("reads an aggregator again after a report that failed", async () => {
    const reads: string[] = [];
    const counting = { ...chain, readContract: async (call: { address: Address; functionName: string }) => (reads.push(`${call.functionName}:${call.address}`), chain.readContract(call)) };
    const mirror = new FeedMirror({ feeds, ...C, intervalMs: 0 }, { chain: counting as never, source: source as never, signers, send: async () => { throw new Error("reverted"); }, log: () => {} });
    expect((await mirror.step(1)).map((o) => o.kind)).toEqual(["failed", "current"]);
    reads.length = 0;
    await mirror.step(2);
    expect(reads).toContain(`latestRoundData:${A(0x10)}`);
    expect(reads).not.toContain(`latestRoundData:${A(0x11)}`);
  });

  it("asks an oracle for all its assets in one call", async () => {
    asked.length = 0;
    const second = { name: "UNI primary", aggregator: A(0x10), source: { kind: "aaveOracle", oracle: A(0xa0), asset: A(0xa2) } } as const;
    const mirror = new FeedMirror({ feeds: [...feeds, second], ...C, intervalMs: 0 }, { chain: chain as never, source: source as never, signers, send: async () => "0x01", log: () => {} });
    expect((await mirror.step(5)).map((o) => o.kind)).toEqual(["updated", "current", "updated"]);
    expect(asked).toEqual([["getAssetsPrices", [[A(0xa1), A(0xa2)]]]]);
  });

  it("reports a failed source as a failed feed and goes on with the next", async () => {
    const mirror = new FeedMirror(
      { feeds, ...C, intervalMs: 0 },
      { chain: chain as never, source: { readContract: async () => { throw new Error("source down"); } } as never, signers, send: async () => "0x01", log: () => {} },
    );
    const out = await mirror.step(5);
    expect(out[0]).toMatchObject({ kind: "failed", detail: "source down" });
    expect(out[1]!.kind).toBe("current");
  });

  it("stamps a feed source's report with the source's own time, and never mirrors a source past its heartbeat", async () => {
    const at = (sourceAt: bigint) => ({
      ...chain,
      readContract: async (call: { address: Address; functionName: string }) =>
        call.address === A(0xf0) ? [1n, 310_000_000_000n, sourceAt, sourceAt, 1n] : chain.readContract(call),
    });
    const sent: TransmitArgs[] = [];
    const fresh = new FeedMirror({ feeds: [feeds[1]!], ...C, intervalMs: 0 }, { chain: at(now - 30n) as never, source: source as never, signers, send: async (_, args) => (sent.push(args), "0x01"), log: () => {} });
    expect((await fresh.step(1)).map((o) => o.kind)).toEqual(["updated"]);
    const [ts] = decodeAbiParameters([{ type: "uint32" }, { type: "bytes32" }, { type: "int192[]" }, { type: "int192" }], sent[0]![1]);
    expect(BigInt(ts)).toBe(now - 30n);
    sent.length = 0;
    const stale = new FeedMirror({ feeds: [feeds[1]!], ...C, intervalMs: 0 }, { chain: at(now - BigInt(SOURCE_MAX_AGE_SECONDS) - 1n) as never, source: source as never, signers, send: async (_, args) => (sent.push(args), "0x01"), log: () => {} });
    const out = await stale.step(1);
    expect(out.map((o) => o.kind)).toEqual(["stale"]);
    expect(sent).toEqual([]);
    expect(mirrorAlerts(out)).toHaveLength(1);
    // The mirror file can give a source a shorter limit.
    const short = new FeedMirror({ feeds: [{ ...feeds[1]!, sourceMaxAgeSeconds: 20 }], ...C, intervalMs: 0 }, { chain: at(now - 30n) as never, source: source as never, signers, send: async () => "0x01", log: () => {} });
    expect((await short.step(1)).map((o) => o.kind)).toEqual(["stale"]);
  });

  it("alerts on failed and stale feeds only", () => {
    expect(mirrorAlerts([{ name: "a", kind: "current", detail: "" }, { name: "b", kind: "updated", detail: "" }, { name: "c", kind: "failed", detail: "x" }]).map((o) => o.name)).toEqual(["c"]);
  });

  it("redacts the source RPC URL from a failure before logging or returning it", async () => {
    const url = "https://source.example/v2/secret-key-123";
    const logged: string[] = [];
    const mirror = new FeedMirror(
      { feeds, ...C, intervalMs: 0 },
      {
        chain: chain as never,
        source: { readContract: async () => { throw new Error(`HTTP request failed. URL: ${url}`); } } as never,
        signers,
        send: async () => "0x01",
        log: (_m, f) => logged.push(JSON.stringify(f)),
        redact: (m) => m.split(url).join("<source RPC>"),
      },
    );
    const out = await mirror.step(5);
    expect(out[0]!.detail).toBe("HTTP request failed. URL: <source RPC>");
    expect(logged.join(" ")).not.toContain("secret-key-123");
    expect(out[1]!.kind).toBe("current");
  });
});
