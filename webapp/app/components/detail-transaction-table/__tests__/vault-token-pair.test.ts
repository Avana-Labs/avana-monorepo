import { describe, expect, it } from "vitest"
import { vaultTokenPair } from "../transaction-token-cell"

describe("vaultTokenPair", () => {
  it("reads the pair from an Avana vault token symbol, nothing from a plain token", () => {
    expect(vaultTokenPair("avuni-USDC-USDT-100-F")).toEqual(["USDC", "USDT"])
    expect(vaultTokenPair("USDC")).toBeNull()
    expect(vaultTokenPair("aave")).toBeNull()
  })
})
