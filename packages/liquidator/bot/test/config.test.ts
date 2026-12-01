// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { describe, expect, it } from "vitest";
import { getAddress, zeroAddress } from "viem";
import { loadConfig, loadSettings, parseTokenAmounts, refuseSecrets } from "../src/config.ts";
import { parseRoutes } from "../src/routes.ts";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const C = "0x00000000000000000000000000000000000000c3";
const base = {
  LIQUIDATION_BOT_RPC_URL: "http://127.0.0.1:8545",
  LIQUIDATION_BOT_CHAIN_ID: "31337",
  LIQUIDATION_BOT_ADAPTER: A,
  LIQUIDATION_BOT_LIQUIDATION_MODULE: B,
  LIQUIDATION_BOT_DEBT_RESERVES: "1, 2",
  LIQUIDATION_BOT_KEYSTORE: "/keys/liquidator",
};

describe("config", () => {
  it("reads the settings with defaults", () => {
    const c = loadConfig(base);
    expect(c.debtReserves).toEqual([1n, 2n]);
    expect(c.flashLiquidator).toBeUndefined();
    expect(c.passwordFile).toBeUndefined();
    expect(c.profitSlippageBps).toBe(50n);
    expect(c.maxTopUp).toBe(0n);
  });

  it("needs a Universal Router, and its v4 params version, with the flash path", () => {
    expect(() => loadConfig({ ...base, LIQUIDATION_BOT_FLASH_LIQUIDATOR: A })).toThrow(/UNIVERSAL_ROUTER/);
    expect(() => loadConfig({ ...base, LIQUIDATION_BOT_FLASH_LIQUIDATOR: A, LIQUIDATION_BOT_UNIVERSAL_ROUTER: B })).toThrow(/V4_EXACT_INPUT/);
    expect(() => loadConfig({ ...base, LIQUIDATION_BOT_UNIVERSAL_ROUTER: B, LIQUIDATION_BOT_V4_EXACT_INPUT: "2.0" })).toThrow(/periphery-1.0 or min-hop-price/);
    const c = loadConfig({
      ...base,
      LIQUIDATION_BOT_FLASH_LIQUIDATOR: A,
      LIQUIDATION_BOT_UNIVERSAL_ROUTER: B,
      LIQUIDATION_BOT_V4_EXACT_INPUT: "min-hop-price",
      LIQUIDATION_BOT_SWAP_ROUTES: `${A}>v3:500>${B}>v4:100:1>${C}`,
      LIQUIDATION_BOT_V4_QUOTER: C,
      LIQUIDATION_BOT_ROUTE_CONNECTORS: `${B}, ${C}`,
    });
    expect(c).toMatchObject({ universalRouter: getAddress(B), v4ExactInput: "min-hop-price", v4Quoter: getAddress(C), routeConnectors: [getAddress(B), getAddress(C)] });
    expect(c.swapRoutes).toEqual([{ tokenIn: getAddress(A), hops: [{ kind: "v3", tokenOut: getAddress(B), fee: 500 }, { kind: "v4", tokenOut: getAddress(C), fee: 100, tickSpacing: 1, hooks: zeroAddress }] }]);
  });

  it("parses a route with a hooked v4 pool and refuses a malformed one", () => {
    expect(parseRoutes(`${A}>v4:3000:60:${B}>${C}`)[0]!.hops[0]).toEqual({ kind: "v4", tokenOut: getAddress(C), fee: 3000, tickSpacing: 60, hooks: getAddress(B) });
    for (const bad of [`${A}>v3:500`, `${A}>v2:500>${B}`, `${A}>v3:500:1>${B}`, `${A}>v4:100>${B}`, `0x12>v3:500>${B}`]) expect(() => parseRoutes(bad)).toThrow(/swap route/);
  });

  it("turns CoW inventory sales on only where CoW trades", () => {
    const env = { ...base, LIQUIDATION_BOT_KEYSTORE: "/k" };
    expect(loadSettings(env).cow).toBeUndefined();
    expect(() => loadSettings({ ...env, LIQUIDATION_BOT_COW_ENABLED: "true" })).toThrow(/does not trade on chain 31337/);
    const s = loadSettings({ ...env, LIQUIDATION_BOT_CHAIN_ID: "8453", LIQUIDATION_BOT_COW_ENABLED: "true", LIQUIDATION_BOT_COW_MIN_SELL: `${A}:1000` });
    expect(s.cow).toMatchObject({ apiUrl: "https://api.cow.fi/base", slippageBps: 100, maxFeeBps: 100, validitySeconds: 1800 });
    expect(s.cow!.minSell.get(A)).toBe(1000n);
    expect(loadSettings({ ...env, LIQUIDATION_BOT_COW_ENABLED: "true", LIQUIDATION_BOT_COW_API_URL: "http://cow.local/" }).cow!.apiUrl).toBe("http://cow.local");
    expect(() => loadSettings({ ...env, LIQUIDATION_BOT_CHAIN_ID: "1", LIQUIDATION_BOT_COW_ENABLED: "true", LIQUIDATION_BOT_COW_SLIPPAGE_BPS: "10001" })).toThrow(/basis-point/);
  });

  it("refuses a key, a mnemonic or a password value in the environment", () => {
    for (const name of ["PRIVATE_KEY", "LIQUIDATION_BOT_PRIVATE_KEY", "ETH_PRIVATEKEY", "MNEMONIC", "LIQUIDATION_BOT_PASSWORD", "SEED_PHRASE"]) {
      expect(() => refuseSecrets({ [name]: "x" })).toThrow(/refusing/);
      expect(() => loadConfig({ ...base, [name]: "x" })).toThrow(/refusing/);
    }
    expect(() => refuseSecrets({ LIQUIDATION_BOT_PASSWORD_FILE: "/run/secrets/p", PRIVATE_KEY: "" })).not.toThrow();
  });

  it("rejects bad values", () => {
    expect(() => loadConfig({ ...base, LIQUIDATION_BOT_ADAPTER: "0x12" })).toThrow(/address/);
    expect(() => loadConfig({ ...base, LIQUIDATION_BOT_KEYSTORE: "" })).toThrow(/KEYSTORE/);
    expect(() => loadConfig({ ...base, LIQUIDATION_BOT_PROFIT_SLIPPAGE_BPS: "10001" })).toThrow(/10,000/);
    expect(() => parseTokenAmounts("X", "0x12:500")).toThrow(/bad entry/);
  });
});
