import { describe, expect, it } from "vitest"
import {
  ACTION_GAS_UNITS,
  loadSandboxSwapFeeUsd,
  sandboxNetworkCostUsd,
  walletGasPrice,
} from "@/app/lib/action-system/network-cost"

describe("Sandbox network cost", () => {
  it("loads the swap engine's quoted cost on demand and scales it by each action's gas", async () => {
    const swapFee = await loadSandboxSwapFeeUsd()
    expect(swapFee).toBeGreaterThan(0)
    // The same promise on a second call: the engine loads once.
    expect(await loadSandboxSwapFeeUsd()).toBe(swapFee)
    expect(sandboxNetworkCostUsd("swap", swapFee)).toBe(swapFee)
    expect(sandboxNetworkCostUsd("loop-open", swapFee)).toBeCloseTo(
      (swapFee * ACTION_GAS_UNITS["loop-open"]) / 180_000,
    )
  })
})

describe("walletGasPrice", () => {
  // 17 Dec: a Sepolia WBTC→LINK swap read "< $0.01" while MetaMask paid 1.5 gwei on 785,692 gas.
  it("adds the wallet's 1.5 gwei tip when the node suggests ~0", () => {
    expect(walletGasPrice({ maxFeePerGas: 12n, maxPriorityFeePerGas: 0n })).toBe(10n + 1_500_000_000n)
  })
  it("keeps a higher node tip", () => {
    expect(walletGasPrice({ maxFeePerGas: 12_000_000_000n + 3_000_000_000n, maxPriorityFeePerGas: 3_000_000_000n })).toBe(13_000_000_000n)
  })
  it("uses a legacy gas price as is", () => {
    expect(walletGasPrice({ gasPrice: 7n })).toBe(7n)
  })
})

describe("gas price polling", () => {
  // A hidden tab read the gas price every minute through the paid node; it now goes through everyWhileVisible.
  it("polls only while the tab is visible, for the gas price and the status feed", async () => {
    const { readFileSync } = await import("node:fs")
    for (const file of ["app/lib/action-system/network-cost.ts", "app/lib/status-page.ts"]) {
      const src = readFileSync(file, "utf8")
      expect(src).toContain("everyWhileVisible(")
      expect(src).not.toMatch(/setInterval\(/)
    }
  })
})
