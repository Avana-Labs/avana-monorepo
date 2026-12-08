// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Convex's own RPC variables: each chain a deployment serves has its own pair (lib/rpc.ts), and a development node is
// read under the names of the chain whose CHAIN_ID_<CHAIN> points at it.

import { describe, expect, it } from "vitest";
import { rpcSuffix } from "../convex/lib/rpc.ts";

describe("Convex RPC variables", () => {
  it("names each supported chain's variables by its chain ID", () => {
    expect(rpcSuffix(1, {})).toBe("MAINNET");
    expect(rpcSuffix(8453, {})).toBe("BASE");
    expect(rpcSuffix(84532, {})).toBe("BASE_SEPOLIA");
  });

  it("reads a development node under the names of the chain it stands in for", () => {
    expect(rpcSuffix(31337, { CHAIN_ID_MAINNET: "31337" })).toBe("MAINNET");
    expect(rpcSuffix(31338, { CHAIN_ID_BASE: "31338" })).toBe("BASE");
    expect(() => rpcSuffix(31337, {})).toThrow(/unsupported chain 31337/);
  });

  it("refuses a chain the services do not support", () => {
    expect(() => rpcSuffix(10, {})).toThrow(/unsupported chain 10/);
  });
});
