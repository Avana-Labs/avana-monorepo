// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Convex's own RPC variables: each chain a deployment serves has its own pair (lib/rpc.ts), and a development node is
// read under the names of the chain whose CHAIN_ID_<CHAIN> points at it.

import { afterEach, describe, expect, it, vi } from "vitest";
import { rpcClient, rpcSuffix } from "../convex/lib/rpc.ts";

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

describe("RPC nodes per read", () => {
  afterEach(() => vi.unstubAllEnvs());
  const urlsOf = (c: ReturnType<typeof rpcClient>) =>
    ((c.transport as unknown as { transports: { value?: { url?: string } }[] }).transports ?? []).map((t) => t.value?.url);

  it("tries the free node first, then the paid one and its fallback", () => {
    vi.stubEnv("RPC_SEPOLIA_FREE", "https://free.example");
    vi.stubEnv("RPC_SEPOLIA", "https://paid.example");
    vi.stubEnv("RPC_SEPOLIA_FALLBACK", "https://spare.example");
    expect(urlsOf(rpcClient(11155111))).toEqual(["https://free.example", "https://paid.example", "https://spare.example"]);
  });

  // A free or public node keeps only recent blocks and answers an old receipt with "not found", not an error, so the
  // fallback never reaches the paid node: reads of old blocks leave the free node out.
  it("reads old blocks from the paid node and its fallback only", () => {
    vi.stubEnv("RPC_SEPOLIA_FREE", "https://free.example");
    vi.stubEnv("RPC_SEPOLIA", "https://paid.example");
    vi.stubEnv("RPC_SEPOLIA_FALLBACK", "https://spare.example");
    expect(urlsOf(rpcClient(11155111, { history: true }))).toEqual(["https://paid.example", "https://spare.example"]);
  });
});
