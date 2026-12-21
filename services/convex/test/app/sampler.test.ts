// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The sampler asks the chain only for what a log says changed: the rows it leaves are the ones a full read would.
import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeEventTopics, parseAbi, toEventSelector } from "viem";
import { type FakeChain, fakeChainClient, fixtureHubsChain, fixtureHubsDeployment, HUB_A, HUBS_RISK_MODULE, LEND_A } from "@avana/services-common/fixtures";
import type { ContractCall } from "@avana/services-common/views";

const node = vi.hoisted(() => ({ client: null as unknown, views: null as unknown }));
vi.mock("../../convex/lib/rpc.ts", async (original) => ({ ...(await original<object>()), rpcClient: () => node.client, pinnedViews: () => node.views }));
import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.*s");
const CHAIN = 1;
const FEED = `0x${"f0".repeat(20)}`;
const AGGREGATOR = `0x${"f1".repeat(20)}`;
const ADD = toEventSelector("Add(uint256,address,uint256,uint256)");

/** A node over the fixture chain, with a native feed, logs and a count of the views it was asked. */
function fakeNode(start: FakeChain) {
  const state = { chain: start, block: 1_000n, answer: 300_000_000_000n, logs: [] as { address: string; topics: string[]; blockNumber: bigint; blockHash: string; logIndex: number }[], views: 0, logRequests: 0, logsDown: false };
  node.views = {
    multicall: async (calls: readonly ContractCall[]) => {
      state.views += calls.length;
      const contracts = fakeChainClient(state.chain);
      return Promise.all(calls.map(async (call) => {
        if (call.address.toLowerCase() !== FEED) return (await contracts.multicall([call]))[0]!;
        const answers: Record<string, unknown> = { latestRoundData: [1n, state.answer, 0n, 0n, 1n], decimals: 8, aggregator: AGGREGATOR };
        return { status: "success" as const, result: answers[call.functionName] };
      }));
    },
  };
  node.client = {
    getBlock: async () => ({ number: state.block, timestamp: 1_767_225_600n + state.block * 12n, baseFeePerGas: 7n }),
    estimateMaxPriorityFeePerGas: async () => 1n,
    getLogs: async ({ address, fromBlock, toBlock }: { address: string[]; fromBlock: bigint; toBlock: bigint }) => {
      state.logRequests++;
      if (state.logsDown) throw new Error("limit exceeded");
      expect(address.length).toBeLessThanOrEqual(10);
      return state.logs.filter((l) => address.includes(l.address) && l.blockNumber >= fromBlock && l.blockNumber <= toBlock);
    },
    multicall: async () => [],
  };
  const log = (address: string, topics: string[]) => state.logs.push({ address, topics, blockNumber: state.block, blockHash: `0x${state.block}`, logIndex: state.logs.length });
  return { state, log, next: () => void (state.block += 25n) };
}

const deployment = {
  chainId: CHAIN,
  hubs: fixtureHubsDeployment.hubs.map((h) => ({ ...h })),
  lendSpokes: [...fixtureHubsDeployment.lendSpokes],
  cdpSpokes: fixtureHubsDeployment.cdpSpokes.map((s) => ({ ...s })),
  integrations: [{ integrationId: 1, kind: "uniswap-v4", lpVault: FEED, riskModule: HUBS_RISK_MODULE, liquidationModule: FEED, aaveAdapter: FEED, flashloanRepay: FEED }],
  markets: [],
  debtReserves: fixtureHubsDeployment.debtReserves.map((r) => ({ ...r, reserveId: r.reserveId.toString() })),
  explorerUrl: "https://etherscan.io",
  nativeUsdFeed: FEED,
  release: "test",
};

/** Hub A's USDC with `extra` more supplied through Lend A. */
const supplied = (chain: FakeChain, extra: bigint): FakeChain => ({
  ...chain,
  hubs: chain.hubs.map((h) => (h.hub !== HUB_A ? h : { ...h, assets: h.assets.map((a, i) => (i !== 0 ? a : { ...a, liquidity: a.liquidity + extra, slices: a.slices.map((s) => (s.spoke === LEND_A ? { ...s, added: s.added + extra } : s)) })) })),
});

async function setUp() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.deployments.setDeployment, deployment as never);
  const chain = fakeNode(fixtureHubsChain.start);
  const run = () => t.action(internal.ingest.sampler.refresh, { chainId: CHAIN });
  const rows = () =>
    t.run(async (ctx) => {
      const plain = (list: object[]) => list.map((row) => JSON.stringify(row, (k, x) => (["_id", "_creationTime", "updatedAt", "blockNumber", "timestamp"].includes(k) ? undefined : x))).sort();
      return { assets: plain(await ctx.db.query("hubAssets").collect()), slices: plain(await ctx.db.query("hubAssetSpokes").collect()), reserves: plain(await ctx.db.query("spokeReserves").collect()) };
    });
  const written = () => t.run(async (ctx) => Object.fromEntries((await ctx.db.query("hubAssets").collect()).map((a) => [`${a.hub}:${a.assetId}`, a.blockNumber])));
  return { t, ...chain, run, rows, written };
}

describe("sampler.refresh", () => {
  beforeEach(() => void vi.stubEnv("BLOB_READ_WRITE_TOKEN", ""));

  it("reads every view once, then none while the chain logs nothing, and still says the prices were checked", async () => {
    const { t, state, next, run, written } = await setUp();
    await run();
    expect(state.views).toBeGreaterThan(100);
    const first = await written();
    const before = (await t.query(api.prices.getPriceStatus, {})).updatedAt!;
    state.views = 0;
    next();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await run();
    expect(state.views).toBe(0);
    expect(await written()).toEqual(first);
    expect((await t.query(api.prices.getPriceStatus, {})).updatedAt).toBeGreaterThan(before);
  });

  it("re-reads the asset a Hub log names and writes only its rows, the same as a full read would", async () => {
    const { state, log, next, run, rows, written } = await setUp();
    await run();
    const first = await written();
    state.views = 0;
    next();
    state.chain = supplied(state.chain, 500_000_000_000n);
    log(HUB_A, [ADD, `0x${"0".repeat(64)}`, `0x${LEND_A.slice(2).padStart(64, "0")}`]);
    await run();
    expect(state.views).toBeGreaterThan(0);
    expect(state.views).toBeLessThan(60);
    const after = await written();
    expect(Object.keys(after).filter((k) => after[k] !== first[k])).toEqual([`${HUB_A}:0`]);

    const fresh = await setUp();
    fresh.state.chain = state.chain;
    await fresh.run();
    expect(await rows()).toEqual(await fresh.rows());
  });

  it("acts on a log once, though the next run sees its block again", async () => {
    const { state, log, next, run } = await setUp();
    await run();
    next();
    log(HUB_A, [ADD, `0x${"0".repeat(64)}`]);
    await run();
    state.views = 0;
    state.block += 1n;
    await run();
    expect(state.views).toBe(0);
  });

  it("takes the native price from the feed's log", async () => {
    const { t, state, log, next, run } = await setUp();
    await run();
    next();
    state.answer = 310_000_000_000n;
    log(AGGREGATOR, encodeEventTopics({ abi: parseAbi(["event AnswerUpdated(int256 indexed current, uint256 indexed roundId, uint256 updatedAt)"]), args: { current: state.answer, roundId: 2n } }) as string[]);
    await run();
    const gas = await t.run((ctx) => ctx.db.query("chainGas").first());
    expect(gas!.nativeUsd8).toBe("310000000000");
  });

  it("reads the prices and totals when the logs can't be read or a seen block was replaced", async () => {
    const { state, log, next, run, rows } = await setUp();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await run();
    const first = await rows();
    next();
    state.logsDown = true;
    state.chain = supplied(state.chain, 700_000_000_000n);
    await run();
    const second = await rows();
    expect(second).not.toEqual(first);
    state.logsDown = false;
    next();
    state.chain = supplied(state.chain, 100_000_000_000n);
    log(HUB_A, [ADD, `0x${"0".repeat(64)}`]);
    await run();
    expect(await rows()).not.toEqual(second);
    state.block += 1n;
    state.logs.length = 0;
    state.chain = supplied(state.chain, -100_000_000_000n);
    await run();
    expect(await rows()).toEqual(second);
  });

  it("reads everything again after the deployment row is written, and once a day", async () => {
    const { t, state, next, run } = await setUp();
    await run();
    const all = state.views;
    await t.mutation(internal.deployments.setDeployment, deployment as never);
    state.views = 0;
    next();
    await run();
    expect(state.views).toBe(all);
    await t.run(async (ctx) => {
      const sample = (await ctx.db.query("chainSamples").first())!;
      await ctx.db.patch(sample._id, { fullAt: sample.fullAt - 24 * 3_600_000 });
    });
    state.views = 0;
    next();
    await run();
    expect(state.views).toBeGreaterThan(all / 2);
  });
});
