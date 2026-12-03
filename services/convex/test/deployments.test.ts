// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The deployment row from a release manifest (schema 2): each integration's core stack, both markets of a pool, the
// debt reserves, and the snapshot reader's deployment built from the row.

import { describe, expect, it } from "vitest";
import { sampleManifest } from "@avana/protocol/manifest/sample";
import { deploymentOfManifest, feedsOfManifest } from "../convex/deployments.ts";
import { chainDeployment } from "../convex/ingest/sampler.ts";

const settings = { explorerUrl: "https://sepolia.etherscan.io", nativeUsdFeed: "0x00000000000000000000000000000000000000f9" };

describe("deploymentOfManifest", () => {
  it("records the integrations, both markets of the pool and the debt reserves", () => {
    const m = sampleManifest();
    const d = deploymentOfManifest(JSON.parse(JSON.stringify(m)), settings);
    expect(d.integrations!.map((x) => [x.integrationId, x.kind, x.aaveAdapter])).toEqual([[1, "uniswap-v3", m.avana.integrations[0]!.aaveAdapter.address]]);
    expect(d.markets!.map((x) => [x.marketId, x.kind])).toEqual([
      ["1", "full-range"],
      ["2", "custom-range"],
    ]);
    expect(d.debtReserves).toEqual([{ spoke: m.debtReserves[0]!.spoke, reserveId: "1", fixedPrice: false }]);
    expect(d.feeRecipient).toBe(m.feeRecipient);
  });

  it("records the routers when the manifest has them, and none before step 13", () => {
    const m = sampleManifest();
    expect(deploymentOfManifest(JSON.parse(JSON.stringify(m)), settings).routers).toBeUndefined();
    const imm = (address: string) => ({ address, codeHash: "0x00", startBlock: 1, artifact: null });
    const withRouters = {
      ...m,
      routers: { borrowRouter: imm("0x00000000000000000000000000000000000000b1"), actionRouter: imm("0x00000000000000000000000000000000000000a1"), permit2: "0x000000000022d473030f116ddee9f6b43ac78ba3", feeSource: m.avana.integrations[0]!.riskModule.address },
    };
    expect(deploymentOfManifest(JSON.parse(JSON.stringify(withRouters)), settings).routers).toEqual({
      borrowRouter: "0x00000000000000000000000000000000000000b1",
      actionRouter: "0x00000000000000000000000000000000000000a1",
      permit2: "0x000000000022d473030f116ddee9f6b43ac78ba3",
    });
  });

  it("records each price feed's heartbeat once, keeping the shorter of two", () => {
    const feeds = feedsOfManifest({
      markets: [{ feeds: [{ feed: "0xAA", heartbeatSeconds: 86_400 }, { feed: "0xbb", heartbeatSeconds: 3_600 }] }],
      debtReserves: [{ feeds: [{ feed: "0xaa", heartbeatSeconds: 3_600 }] }, { feeds: [] }],
    });
    expect(feeds).toEqual([
      { feed: "0xaa", heartbeatSeconds: 3_600 },
      { feed: "0xbb", heartbeatSeconds: 3_600 },
    ]);
    const fromSample = deploymentOfManifest(JSON.parse(JSON.stringify(sampleManifest())), settings).feeds ?? [];
    for (const f of fromSample) expect(f.heartbeatSeconds).toBeGreaterThan(0);
  });

  it("refuses a manifest of the replaced schema", () => {
    expect(() => deploymentOfManifest({ ...sampleManifest(), schemaVersion: 1 }, settings)).toThrow(/schema 1/);
  });

  it("gives the snapshot reader each market with its integration's RiskModule", () => {
    const m = sampleManifest();
    const d = deploymentOfManifest(JSON.parse(JSON.stringify(m)), settings);
    const row = { ...d, _id: "x", _creationTime: 0, chainSlug: "sepolia", cdpSpokes: d.cdpSpokes.map((s) => ({ address: (s as string).toLowerCase() })) } as never;
    const dep = chainDeployment(row);
    expect(dep.markets.map((x) => [x.marketId, x.riskModule])).toEqual([
      [1n, m.avana.integrations[0]!.riskModule.address],
      [2n, m.avana.integrations[0]!.riskModule.address],
    ]);
  });
});
