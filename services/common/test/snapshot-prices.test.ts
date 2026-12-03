import { describe, expect, it } from "vitest";
import { fakeChainClient, fixtureHubsChain, fixtureHubsDeployment } from "../src/views/fixtures.ts";
import { readChainSnapshot } from "../src/views/snapshot.ts";
import type { FakeChain } from "../src/views/fixtureChain.ts";

// anvil QA F-052 (2 Dec 2026): one reserve's feed answered 0, its oracle reverted, and the sampler's single all-or-
// nothing read stopped every price. Each price is now read on its own (Josue's call: partial, a status per asset).
const at = { blockNumber: 1n, timestamp: 1_700_000_000 };

/** The fixture chain with one Hub asset priced at 0 on every Lend Spoke that lends it, which Aave's oracle refuses. */
const target = fixtureHubsChain.later.lendSpokes[0]!.reserves[0]!;
function withZeroFeed(): FakeChain {
  const chain = fixtureHubsChain.later;
  const same = (r: { hub: string; assetId: number }) => r.hub === target.hub && r.assetId === target.assetId;
  return {
    ...chain,
    lendSpokes: chain.lendSpokes.map((spoke) => ({ ...spoke, reserves: spoke.reserves.map((r) => (same(r) ? { ...r, price: 0n } : r)) })),
  };
}

describe("one reserve's price failing", () => {
  it("still samples every other price, and flags that asset's price as failed", async () => {
    const healthy = await readChainSnapshot(fakeChainClient(fixtureHubsChain.later), fixtureHubsDeployment, at);
    const partial = await readChainSnapshot(fakeChainClient(withZeroFeed()), fixtureHubsDeployment, at);

    const failed = partial.hubAssets.filter((a) => a.priceFailed);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.priceUsd8).toBe("0");
    expect(failed[0]!.hub.toLowerCase()).toBe(target.hub.toLowerCase());
    expect(failed[0]!.assetId).toBe(String(target.assetId));

    // Every other asset keeps its sampled price.
    const key = (a: { hub: string; assetId: string }) => `${a.hub}:${a.assetId}`;
    for (const asset of partial.hubAssets.filter((a) => !a.priceFailed)) {
      const before = healthy.hubAssets.find((a) => key(a) === key(asset))!;
      expect(asset.priceUsd8).toBe(before.priceUsd8);
      expect(BigInt(asset.priceUsd8)).toBeGreaterThan(0n);
    }
    expect(healthy.hubAssets.some((a) => a.priceFailed)).toBe(false);
  });
});
