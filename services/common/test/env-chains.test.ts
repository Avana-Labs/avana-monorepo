// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Environment reads, chain lookup and the keys shared by the indexer, the export and Convex.

import { describe, expect, it } from "vitest";
import { blocksFor, chainById } from "../src/chains.ts";
import { intEnv, listEnv, optionalEnv, requireEnv, rpcEndpoints } from "../src/env.ts";
import { accountKey, compareProvenance, logKey, type Provenance } from "../src/provenance.ts";

describe("environment", () => {
  it("reads the chain's node from RPC_URL, RPC_URL_FALLBACK and RPC_URL_WS", () => {
    expect(rpcEndpoints({ RPC_URL: "http://a", RPC_URL_FALLBACK: "http://b" })).toEqual({ url: "http://a", fallback: "http://b", ws: undefined });
    expect(rpcEndpoints({ RPC_URL: "http://a", RPC_URL_FALLBACK: "http://b", RPC_URL_WS: "ws://a" }).ws).toBe("ws://a");
    expect(() => rpcEndpoints({ RPC_URL: "http://a" })).toThrow(/missing environment variable RPC_URL_FALLBACK/);
    expect(() => rpcEndpoints({ RPC_URL_FALLBACK: "http://b" })).toThrow(/missing environment variable RPC_URL$/);
  });

  it("refuses a fallback that is RPC_URL again", () => {
    expect(() => rpcEndpoints({ RPC_URL: "http://a", RPC_URL_FALLBACK: " http://a " })).toThrow(/RPC_URL_FALLBACK must be a second endpoint/);
  });

  it("treats a blank required value as missing", () => {
    expect(() => requireEnv({ X: "   " }, "X")).toThrow(/missing environment variable X/);
    expect(requireEnv({ X: " v " }, "X")).toBe("v");
    expect(optionalEnv({ X: "" }, "X")).toBeUndefined();
  });

  it("splits lists and drops empty entries", () => {
    expect(listEnv({ L: " a, ,b,," }, "L")).toEqual(["a", "b"]);
    expect(listEnv({}, "L")).toEqual([]);
  });

  it("accepts only non-negative integers for integer variables", () => {
    expect(intEnv({ N: "42" }, "N")).toBe(42);
    expect(() => intEnv({ N: "-1" }, "N")).toThrow();
    expect(() => intEnv({ N: "1.5" }, "N")).toThrow();
  });
});

describe("chains", () => {
  it("looks a chain up by its ID and refuses an unsupported one", () => {
    expect(chainById(8453)).toEqual({ id: 8453, key: "chain8453", blockTimeSeconds: 2, hasSequencer: true, privateFlow: "sequencer" });
    expect(chainById(11155111)).toMatchObject({ key: "chain11155111", blockTimeSeconds: 12, hasSequencer: false, privateFlow: "builders" });
    expect(chainById(31337).blockTimeSeconds).toBe(12);
    expect(chainById(31338).blockTimeSeconds).toBe(2);
    expect(() => chainById(10)).toThrow(/unsupported chain 10/);
  });

  it("rounds block counts up: 60 s is 5 Ethereum blocks and 30 Base blocks, 13 s is 2 Ethereum blocks", () => {
    expect(blocksFor(chainById(1), 60)).toBe(5);
    expect(blocksFor(chainById(8453), 60)).toBe(30);
    expect(blocksFor(chainById(1), 13)).toBe(2);
  });
});

describe("keys and ordering", () => {
  const p = (blockNumber: bigint, logIndex: number): Provenance => ({
    chainId: 1,
    blockNumber,
    blockHash: "0x01",
    blockTimestamp: 0n,
    txHash: "0xABCD",
    logIndex,
  });

  it("keys logs and accounts case-insensitively", () => {
    expect(logKey(p(1n, 3))).toBe("1:0xabcd:3");
    expect(accountKey(8453, "0xAA", "0xBb")).toBe("8453:0xaa:0xbb");
  });

  it("orders logs by block, then log index", () => {
    const sorted = [p(2n, 0), p(1n, 5), p(1n, 2)].sort(compareProvenance);
    expect(sorted.map((x) => [x.blockNumber, x.logIndex])).toEqual([[1n, 2], [1n, 5], [2n, 0]]);
  });
});
