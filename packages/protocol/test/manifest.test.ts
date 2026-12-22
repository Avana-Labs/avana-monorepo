// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Release manifest schema, validator and contract table.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contractTable, parseManifest, releaseManifestSchema, validate } from "../src/manifest/index.ts";
import { integrationArtifacts } from "../src/manifest/produce.ts";
import { routedMarketCheck } from "../src/manifest/verify.ts";
import { A, H, sampleManifest } from "./fixtures/manifest.ts";

describe("release manifest schema", () => {
  it("accepts a complete manifest", () => {
    expect(validate(sampleManifest())).toEqual([]);
  });

  it("names every missing, malformed or unknown field", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    delete m.feeRecipient;
    m.avana.accessManager.address = "0x1234";
    m.markets[0].kind = "narrow";
    m.extra = 1;
    const paths = validate(m).map((e) => e.path);
    expect(paths).toContain("$.feeRecipient");
    expect(paths).toContain("$.avana.accessManager.address");
    expect(paths).toContain("$.markets[0].kind");
    expect(paths).toContain("$.extra");
  });

  it("refuses a release that is not a semantic version tag and an unknown network", () => {
    const m = { ...sampleManifest(), release: "latest", network: "mainnet" };
    expect(validate(m).map((e) => e.path)).toEqual(["$.network", "$.release"]);
  });

  it("refuses the schema 1 manifest of the replaced contracts", () => {
    expect(() => parseManifest(JSON.stringify({ ...sampleManifest(), schemaVersion: 1 }))).toThrow(/schemaVersion/);
  });

  it("holds each pool to one Full range market and one LTV", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.markets[1].kind = "full-range";
    m.markets[1].ltvBps = 8000;
    const paths = validate(m).map((e) => e.path);
    expect(paths).toContain("$.markets[1].kind");
    expect(paths).toContain("$.markets[1].ltvBps");
  });

  // S7-105: a pool listed again with another width keeps its older Custom range market beside the new one.
  it("accepts a newer Custom range market beside the pool's older one, and refuses a market id listed twice", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.markets.push({ ...structuredClone(m.markets[1]), marketId: "3", bandLower: -10, bandUpper: 10 });
    expect(validate(m)).toEqual([]);
    m.markets[2].marketId = "2";
    expect(validate(m).map((e) => e.path)).toEqual(["$.markets[2].marketId"]);
    m.markets[2].marketId = "3";
    m.markets[2].ltvBps = m.markets[1].ltvBps - 100;
    expect(validate(m).map((e) => e.path)).toEqual(["$.markets[2].ltvBps", "$.markets[2].ltvBps"]);
  });

  it("refuses a market of an unlisted integration, an inverted band and a pair of tokens that is not two", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.markets[0].integrationId = 9;
    m.markets[1].bandLower = 200;
    m.markets[1].tokens = [A(60)];
    const paths = validate(m).map((e) => e.path);
    expect(paths).toContain("$.markets[0].integrationId");
    expect(paths).toContain("$.markets[1].bandUpper");
    expect(paths).toContain("$.markets[1].tokens");
  });

  it("takes the keeper top-up wallet and its refill rule, or null", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.roles.keeperTopUp = null;
    expect(validate(m)).toEqual([]);
    delete m.roles.keeperTopUp;
    expect(validate(m).map((e) => e.path)).toEqual(["$.roles.keeperTopUp"]);
  });

  it("accepts a Uniswap v4 integration with its PoolManager, and the PoolManager is optional", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.avana.integrations.push({ ...m.avana.integrations[0], integrationId: 3, kind: "uniswap-v4" });
    m.uniswapV4 = { poolManager: { address: A(70), codeHash: H(70), startBlock: 5, artifact: null } };
    expect(validate(m)).toEqual([]);
    delete m.uniswapV4;
    expect(validate(m)).toEqual([]);
  });

  it("accepts the routers of step 13, which are optional, and refuses a malformed entry", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    const router = (n: number) => ({ address: A(n), codeHash: H(n), startBlock: 9, artifact: `AvanaBorrowRouter.sol:AvanaBorrowRouter` });
    m.routers = { borrowRouter: router(80), actionRouter: { ...router(81), artifact: "AvanaActionRouter.sol:AvanaActionRouter" }, permit2: A(82), feeSource: A(83) };
    expect(validate(m)).toEqual([]);
    delete m.routers;
    expect(validate(m)).toEqual([]);
    m.routers = { borrowRouter: { address: A(80) }, actionRouter: router(81), permit2: "0x1", feeSource: A(83) };
    const paths = validate(m).map((e) => e.path);
    expect(paths).toContain("$.routers.borrowRouter.codeHash");
    expect(paths).toContain("$.routers.permit2");
  });

  it("refuses an unknown integration kind and a malformed Uniswap v4 PoolManager", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.avana.integrations[0].kind = "curve";
    m.uniswapV4 = { poolManager: { address: A(70) } };
    const paths = validate(m).map((e) => e.path);
    expect(paths).toContain("$.avana.integrations[0].kind");
    expect(paths).toContain("$.uniswapV4.poolManager.codeHash");
    expect(paths).toContain("$.uniswapV4.poolManager.startBlock");
  });

  it("the committed schema file is the schema object", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    const committed = JSON.parse(readFileSync(join(root, "contracts/deployments/release-manifest.schema.json"), "utf8"));
    expect(committed).toEqual(JSON.parse(JSON.stringify(releaseManifestSchema)));
  });
});

// S7-105: the chain check compared every Custom range row with the routed market, so a pool listed again failed it.
describe("a market row against its pool's route", () => {
  const markets = (() => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.markets.push({ ...structuredClone(m.markets[1]), marketId: "3", bandLower: -10, bandUpper: 10 });
    return m.markets as ReturnType<typeof sampleManifest>["markets"];
  })();
  const [full, older, newer] = markets;

  it("passes the routed market, and an older Custom range market whose newer row holds the route", () => {
    expect(routedMarketCheck(markets, newer!, 3n)).toEqual({ ok: true, detail: "" });
    expect(routedMarketCheck(markets, older!, 3n)).toEqual({ ok: true, detail: "replaced by market 3" });
    expect(routedMarketCheck(markets, full!, 1n)).toEqual({ ok: true, detail: "" });
  });

  it("fails a row the pool does not route to when no newer row of the manifest holds the route", () => {
    // The chain routes to a market the manifest does not list, or back to an older id, or to another pool's market.
    expect(routedMarketCheck(markets, older!, 4n)).toEqual({ ok: false, detail: "the pool routes to market 4" });
    expect(routedMarketCheck(markets, newer!, 2n).ok).toBe(false);
    expect(routedMarketCheck(markets.slice(0, 2), older!, 3n).ok).toBe(false);
    expect(routedMarketCheck([full!, older!, { ...newer!, pool: H(99) }], older!, 3n).ok).toBe(false);
    // A Full range market is never replaced.
    expect(routedMarketCheck([...markets, { ...full!, marketId: "5" }], full!, 5n).ok).toBe(false);
  });
});

describe("contract table", () => {
  it("lists every contract with its explorer link and code hash, grouped by integration, and marks stand-ins", () => {
    const md = contractTable(sampleManifest());
    expect(md).toContain("# Avana v1.0.0 on sepolia");
    expect(md).toContain(`[${A(13)}](https://sepolia.etherscan.io/address/${A(13)})`);
    expect(md).toContain("## Avana integration 1 (uniswap-v3)");
    expect(md).toContain("Vault token, market 2 (USDC-USDT-100 custom)");
    expect(md).toContain("USDC (test-network stand-in)");
    expect(md).toContain(H(11));
  });

  it("labels the Uniswap v4 group", () => {
    const m = structuredClone(sampleManifest()) as Record<string, any>;
    m.external.push({ name: "PoolManager", group: "uniswap-v4", address: A(70), codeHash: H(70), implementation: null, standIn: false });
    expect(contractTable(m as ReturnType<typeof sampleManifest>)).toContain("## Uniswap v4");
  });
});

describe("integration artifacts", () => {
  it("names the LPVault of each kind", () => {
    expect(integrationArtifacts("uniswap-v3")).toEqual({ lpVault: "UniswapV3Integration.sol:UniswapV3Integration" });
    expect(integrationArtifacts("slipstream").lpVault).toBe("SlipstreamIntegration.sol:SlipstreamIntegration");
    expect(integrationArtifacts("uniswap-v4")).toEqual({ lpVault: "UniswapV4Integration.sol:UniswapV4Integration" });
    expect(() => integrationArtifacts("curve")).toThrow(/unknown integration kind/);
  });
});
