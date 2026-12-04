// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The hourly sampler at a block inside the release's deployment (lib/sampleSnapshot.ts). On Sepolia (3 Dec 2026) the
// second sample fell at a block where a CDP Spoke was live but market 1's LPOracle had no code yet; the snapshot's
// all-or-nothing read failed on its `decimals`, and the indexer restarted into the same block. The fixture chain below
// is that block: the deployment lists a market (and, in one case, a debt reserve) the chain does not have yet.

import { describe, expect, it } from "vitest";
import { type CallResult, type ContractCall, type ViewClient, readChainSnapshot } from "@avana/services-common/views";
import { type FakeChain, fakeChainClient, fixtureHubsChain, fixtureHubsDeployment } from "@avana/services-common/fixtures";
import { readSampleSnapshot } from "../src/lib/sampleSnapshot.ts";

const at = { blockNumber: 12_263_941n, timestamp: 1_796_300_000 };
const chain = fixtureHubsChain.later;
// Market 2 (Custom range on CDP A): its Spoke is live, its vault token, LPOracle and reserve are not deployed yet.
const pending = chain.markets.find((m) => m.marketId === 2n)!;
const midDeploy: FakeChain = { ...chain, markets: chain.markets.filter((m) => m !== pending) };

/** The chain with one call kind refused on every contract, a failure that is neither a market nor a debt reserve. */
function refusing(client: ViewClient, functionName: string): ViewClient {
  return {
    multicall: async (calls: readonly ContractCall[]): Promise<readonly CallResult[]> => {
      const out = await client.multicall(calls);
      return out.map((r, i) => (calls[i]!.functionName === functionName ? { status: "failure" as const, error: new Error("refused") } : r));
    },
  };
}

describe("a sample inside the release's deployment", () => {
  it("fails the plain snapshot read, as the indexer did on Sepolia", async () => {
    await expect(readChainSnapshot(fakeChainClient(midDeploy), fixtureHubsDeployment, at)).rejects.toThrow(/ reverted: /);
  });

  it("reads the markets that exist, leaves out the one that does not, and says so", async () => {
    const warnings: string[] = [];
    const snap = await readSampleSnapshot(fakeChainClient(midDeploy), fixtureHubsDeployment, at, (w) => warnings.push(w));
    expect(snap.markets.map((m) => m.marketId).sort()).toEqual(["1", "3"]);
    expect(snap.hubAssets.length).toBeGreaterThan(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("1 market(s) and 0 debt reserve(s)");
    expect(warnings[0]).toContain("markets 1:2");
  });

  it("leaves out a debt reserve its Spoke has not listed yet", async () => {
    const spoke = chain.cdpSpokes[0]!;
    const missing = spoke.debtReserves.find((r) => r.reserveId === 3n)!;
    const unlisted: FakeChain = {
      ...chain,
      cdpSpokes: chain.cdpSpokes.map((s) => (s === spoke ? { ...s, debtReserves: s.debtReserves.filter((r) => r !== missing) } : s)),
    };
    await expect(readChainSnapshot(fakeChainClient(unlisted), fixtureHubsDeployment, at)).rejects.toThrow(/ reverted: /);
    const warnings: string[] = [];
    const snap = await readSampleSnapshot(fakeChainClient(unlisted), fixtureHubsDeployment, at, (w) => warnings.push(w));
    const key = (r: { spoke: string; reserveId: string }) => `${r.spoke.toLowerCase()}:${r.reserveId}`;
    expect(snap.spokeReserves.map(key)).not.toContain(`${spoke.spoke.toLowerCase()}:3`);
    expect(snap.spokeReserves.map(key)).toContain(`${spoke.spoke.toLowerCase()}:1`);
    expect(warnings[0]).toContain("0 market(s) and 1 debt reserve(s)");
  });

  it("reads a block where everything exists exactly as before, with no extra call", async () => {
    const plain = fakeChainClient(chain);
    const sampled = fakeChainClient(chain);
    const expected = await readChainSnapshot(plain, fixtureHubsDeployment, at);
    const snap = await readSampleSnapshot(sampled, fixtureHubsDeployment, at, (w) => {
      throw new Error(`unexpected warning: ${w}`);
    });
    expect(snap).toEqual(expected);
    expect(sampled.calls.length).toBe(plain.calls.length);
  });

  it("still fails when what cannot be read is not a market or a debt reserve", async () => {
    // A Hub asset's configuration, read all-or-nothing by the topology: no market or reserve to leave out.
    const client = refusing(fakeChainClient(chain), "getAssetConfig");
    await expect(readSampleSnapshot(client, fixtureHubsDeployment, at, () => {})).rejects.toThrow(/getAssetConfig on .* reverted: /);
  });
});
