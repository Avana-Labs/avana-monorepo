import { describe, expect, it } from "vitest"
import {
  ACTION_GAS_UNITS,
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
