import { describe, expect, it } from "vitest"
import { poolSymbolsFromId, readablePoolName } from "@/app/lib/pool-names"

describe("readablePoolName", () => {
  it("reads the pair out of a raw pool id", () => {
    expect(readablePoolName("uni-USDC-USDT-100")).toBe("USDC / USDT")
    expect(readablePoolName("univ4-loop-USDC-USDT")).toBe("USDC / USDT")
    expect(readablePoolName("slip-USDC-USDT-cl1")).toBe("USDC / USDT")
  })

  it("keeps a name that already reads as a pair, and one that names no pair", () => {
    expect(readablePoolName("ETH / USDC LP")).toBe("ETH / USDC LP")
    expect(readablePoolName("Stable pool")).toBe("Stable pool")
    expect(poolSymbolsFromId("ETH / USDC LP")).toEqual(["ETH", "USDC"])
  })
})
