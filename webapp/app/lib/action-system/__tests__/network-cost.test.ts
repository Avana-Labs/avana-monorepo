import { describe, expect, it } from "vitest"
import {
  ACTION_GAS_UNITS,
  gasPriceNow,
  loadSandboxSwapFeeUsd,
  sandboxNetworkCostUsd,
} from "@/app/lib/action-system/network-cost"

describe("Sandbox network cost", () => {
  it("loads the swap engine's quoted cost on demand and scales it by each action's gas", async () => {
    const swapFee = await loadSandboxSwapFeeUsd()
    expect(swapFee).toBeGreaterThan(0)
    // The same promise on a second call: the engine loads once.
    expect(await loadSandboxSwapFeeUsd()).toBe(swapFee)
    expect(sandboxNetworkCostUsd("swap", swapFee)).toBe(swapFee)
    expect(sandboxNetworkCostUsd("loop-open", swapFee)).toBeCloseTo(
      (swapFee * ACTION_GAS_UNITS["loop-open"]) / ACTION_GAS_UNITS.swap,
    )
  })
})

describe("gasPriceNow", () => {
  // A withdraw was sent at 0.05 gwei while a fixed 1.5 gwei tip read 27 times that.
  it("is the base fee plus the node's own tip, with no floor", () => {
    expect(gasPriceNow({ maxFeePerGas: 60_000_000n + 1_000n, maxPriorityFeePerGas: 1_000n })).toBe(50_001_000n)
    expect(gasPriceNow({ maxFeePerGas: 12_000_000_000n + 3_000_000_000n, maxPriorityFeePerGas: 3_000_000_000n })).toBe(13_000_000_000n)
  })
})

