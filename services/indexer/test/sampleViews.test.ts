// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// COST BUDGET of the hourly sampler's account reads (lib/sampleViews.ts): an RPC plan bills each `eth_call`, and the
// reads grow with the number of accounts. 20,000 accounts (10,000 users with two positions) must stay within 334
// requests an hour; with viem's default batch they were 2,667 (267 per 2,000 accounts, below).

import { createPublicClient, custom, decodeFunctionData, encodeFunctionResult, multicall3Abi } from "viem";
import { describe, expect, it } from "vitest";
import { type ContractCall, spokeViewsAbi } from "@avana/services-common/views";
import { SAMPLE_MULTICALL_BYTES, sampleViews } from "../src/lib/sampleViews.ts";

const SPOKE = "0x00000000000000000000000000000000000000a1" as const;
const account = (i: number) => `0x${(i + 1).toString(16).padStart(40, "0")}` as `0x${string}`;

/** A node that answers every aggregate3 with empty successes and counts the requests it was sent. */
function countingClient() {
  const sent = { requests: 0, calls: 0, largestBytes: 0 };
  const client = createPublicClient({
    transport: custom({
      request: async ({ method, params }: { method: string; params: [{ data: `0x${string}` }] }) => {
        if (method !== "eth_call") throw new Error(`unexpected ${method}`);
        const inner = decodeFunctionData({ abi: multicall3Abi, data: params[0].data }).args![0] as readonly { callData: `0x${string}` }[];
        sent.requests++;
        sent.calls += inner.length;
        sent.largestBytes = Math.max(sent.largestBytes, inner.reduce((n, c) => n + (c.callData.length - 2) / 2, 0));
        return encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: inner.map(() => ({ success: true, returnData: `0x${"00".repeat(64)}` as const })) });
      },
    }),
  });
  return { client, sent };
}

/** The sampler's reads of one account: its collateral and its debt in one reserve (handlers/series.ts). */
const readsOf = (i: number): ContractCall[] => [
  { address: SPOKE, abi: spokeViewsAbi, functionName: "getUserSuppliedAssets", args: [1n, account(i)] },
  { address: SPOKE, abi: spokeViewsAbi, functionName: "getUserDebt", args: [2n, account(i)] },
];

describe("the hourly sampler's account reads", () => {
  it.each([
    [20, 1],
    [2_000, 34],
    [20_000, 334],
  ])("reads %i accounts in at most %i requests", async (accounts, budget) => {
    const { client, sent } = countingClient();
    const results = await sampleViews(client as never).multicall(Array.from({ length: accounts }, (_, i) => readsOf(i)).flat());
    expect(results).toHaveLength(accounts * 2);
    expect(sent.calls).toBe(accounts * 2);
    expect(sent.requests).toBeLessThanOrEqual(budget);
    expect(sent.largestBytes).toBeLessThanOrEqual(SAMPLE_MULTICALL_BYTES);
  });

  it("was 8 times as many requests with viem's default batch", async () => {
    const { client, sent } = countingClient();
    await client.multicall({ contracts: Array.from({ length: 2_000 }, (_, i) => readsOf(i)).flat() as never, allowFailure: true, multicallAddress: "0xcA11bde05977b3631167028862bE2a173976CA11" });
    expect(sent.requests).toBe(267);
  });
});
