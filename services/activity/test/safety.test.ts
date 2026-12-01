// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The activity tool's chain rules: Anvil and the two test networks only (a test network only with --testnet, every
// mainnet refused), the clock moved on Anvil only, the history schedule, the daily gas budget and secrets from files.

import { describe, expect, it } from "vitest";
import { DailyGasBudget, assertClockMayMove, chainMode, historySchedule } from "../src/safety.ts";
import { loadConfig, refuseSecretNames } from "../src/config.ts";

describe("chainMode", () => {
  it("runs on Anvil without --testnet and refuses --testnet there", () => {
    expect(chainMode(31337, { testnet: false })).toBe("anvil");
    expect(() => chainMode(31337, { testnet: true })).toThrow(/Anvil/);
  });
  it("runs on Sepolia and Base Sepolia only with --testnet", () => {
    for (const id of [11155111, 84532]) {
      expect(() => chainMode(id, { testnet: false })).toThrow(/--testnet/);
      expect(chainMode(id, { testnet: true })).toBe("testnet");
    }
  });
  it("refuses every mainnet and any other chain, flag or not", () => {
    for (const id of [1, 8453, 10, 42161, 137, 31338, 5]) {
      expect(() => chainMode(id, { testnet: true })).toThrow(/refusing chain/);
      expect(() => chainMode(id, { testnet: false })).toThrow(/refusing chain/);
    }
  });
});

describe("assertClockMayMove", () => {
  it("allows an Anvil node on 31337 only", () => {
    expect(() => assertClockMayMove(31337, "anvil/v1.4.0")).not.toThrow();
    expect(() => assertClockMayMove(31337, "Geth/v1.14")).toThrow(/Anvil node/);
    expect(() => assertClockMayMove(11155111, "anvil/v1.4.0")).toThrow(/only on Anvil/);
  });
});

describe("historySchedule", () => {
  it("spreads the rounds over the days", () => {
    expect(historySchedule(3, 4)).toEqual({ rounds: 12, stepSeconds: 21_600 });
    expect(() => historySchedule(0, 4)).toThrow();
    expect(() => historySchedule(2.5, 4)).toThrow();
  });
});

describe("DailyGasBudget", () => {
  it("stops at the limit and resets on the next UTC day", () => {
    let now = new Date("2026-12-01T10:00:00Z");
    const b = new DailyGasBudget(100n, () => now);
    b.record(60n);
    expect(b.hasRoom()).toBe(true);
    b.record(40n);
    expect(b.hasRoom()).toBe(false);
    now = new Date("2026-12-02T00:00:01Z");
    expect(b.hasRoom()).toBe(true);
    expect(b.spentToday()).toBe(0n);
  });
});

describe("configuration", () => {
  const env = { ACTIVITY_RPC_URL: "http://127.0.0.1:8545", AVANA_MANIFEST: "/m.json" };
  it("refuses secret-like variable names", () => {
    expect(() => refuseSecretNames({ ACTIVITY_FUNDER_PRIVATE_KEY: "x" })).toThrow(/refusing/);
    expect(() => refuseSecretNames({ ACTIVITY_WALLET_MNEMONIC: "x" })).toThrow(/refusing/);
    expect(() => refuseSecretNames({ ACTIVITY_WALLET_PASSWORD_FILE: "/run/secrets/p" })).not.toThrow();
  });
  it("reads the seed flags", () => {
    const c = loadConfig(["seed", "--testnet", "--history-days", "3", "--only", "lend,swap"], env);
    expect(c).toMatchObject({ command: "seed", testnet: true, historyDays: 3, kinds: ["lend", "swap"] });
    expect(() => loadConfig(["seed", "--only", "mint"], env)).toThrow(/--only/);
    expect(() => loadConfig(["seed"], { ...env, ACTIVITY_FUNDER_KEYSTORE: "/k" })).toThrow(/together/);
  });
});
