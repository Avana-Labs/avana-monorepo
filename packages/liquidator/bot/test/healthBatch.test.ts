// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// RPC bill of the health pass: one batch of health reads is one request to the node.

import { afterEach, describe, expect, it, vi } from "vitest";
import { type Address, type Hex, decodeFunctionData, encodeFunctionResult, multicall3Abi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { spokeAbi } from "../src/abis.ts";
import { HEALTH_READS_PER_CALL, viemChain } from "../src/viemChain.ts";

const SPOKE = "0x00000000000000000000000000000000000000a4" as Address;
const account = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const HEALTHY = encodeFunctionResult({ abi: spokeAbi, functionName: "getUserAccountData", result: { riskPremium: 0n, avgCollateralFactor: 0n, healthFactor: 3n * 10n ** 18n, totalCollateralValue: 0n, totalDebtValueRay: 0n, activeCollateralCount: 1n, borrowCount: 1n } });

/** A node that answers every Multicall3 call, and counts the `eth_call` requests it was sent. */
function node() {
  const calls: number[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { id: number; method: string; params: [{ data: Hex }] } | { id: number; method: string; params: [{ data: Hex }] }[];
    const answer = (request: { id: number; method: string; params: [{ data: Hex }] }) => {
      if (request.method !== "eth_call") throw new Error(`unexpected ${request.method}`);
      const { args } = decodeFunctionData({ abi: multicall3Abi, data: request.params[0].data });
      const reads = (args![0] as readonly unknown[]).length;
      calls.push(reads);
      return { jsonrpc: "2.0", id: request.id, result: encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: Array.from({ length: reads }, () => ({ success: true, returnData: HEALTHY })) }) };
    };
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)), { headers: { "content-type": "application/json" } });
  });
  return calls;
}

/** The pass's own loop over the accounts (pass.ts): a batch at a time, each batch's reads issued together. */
async function healthPass(accounts: number, batch: number): Promise<void> {
  const chain = viemChain("http://node.test", 1, privateKeyToAccount(generatePrivateKey()));
  for (let offset = 0; offset < accounts; offset += batch) {
    const reads = Array.from({ length: Math.min(batch, accounts - offset) }, (_, i) => chain.read<{ healthFactor: bigint }>({ address: SPOKE, abi: spokeAbi, functionName: "getUserAccountData", args: [account(offset + i + 1)] }));
    for (const read of await Promise.all(reads)) expect(read.healthFactor).toBe(3n * 10n ** 18n);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("health pass requests", () => {
  // COST BUDGET: a pass over N accounts is ceil(N / 455) requests. 10,000 accounts: 22 a pass.
  it.each([[100, 1], [455, 1], [2_000, 5], [10_000, 22]])("reads %i accounts in %i requests", async (accounts, budget) => {
    const calls = node();
    await healthPass(accounts, HEALTH_READS_PER_CALL);
    expect(calls.length).toBeLessThanOrEqual(budget);
    expect(calls.reduce((sum, n) => sum + n, 0)).toBe(accounts);
  });

  it("took two requests a batch at the old batch of 512: 39 for 10,000 accounts", async () => {
    const calls = node();
    await healthPass(10_000, 512);
    expect(calls).toHaveLength(39);
  });
});
