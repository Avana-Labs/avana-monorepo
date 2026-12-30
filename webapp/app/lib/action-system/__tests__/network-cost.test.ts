import { describe, expect, it } from "vitest"
import {
  ACTION_GAS_UNITS,
  BATCH_OVERHEAD_GAS_UNITS,
  actionGasUnits,
  approvalCount,
  gasPriceNow,
  paidGasPrice,
  loadSandboxSwapFeeUsd,
  sendsTransaction,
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


describe("paidGasPrice", () => {
  // Sepolia wallets paid about 1 gwei while the node suggested a 2 wei tip: a deposit read $0.06 and cost $0.87.
  it("is the next base fee plus the median of recent blocks' 75th percentile tip", () => {
    const history = {
      baseFeePerGas: [20_000_000n, 19_000_000n, 18_000_000n],
      reward: [[980_000_000n], [20_000_000n], [990_000_000n], [975_000_000n]],
    }
    expect(paidGasPrice(history)).toBe(18_000_000n + 980_000_000n)
  })

  // A Loop read $0.03 and the wallet paid $2.76: its tip was far above the recent blocks' one.
  it("takes the highest of the wallet's last tip, the node's suggestion and the recent blocks' tip", () => {
    const history = { baseFeePerGas: [18_000_000n], reward: [[3_000_000n]] }
    expect(paidGasPrice(history, 300_000_000n)).toBe(318_000_000n)
    expect(paidGasPrice(history, null, 1_000_000_000n)).toBe(1_018_000_000n)
    expect(paidGasPrice(history, 1_000n, 2n)).toBe(21_000_000n)
  })

  it("is null without a base fee", () => {
    expect(paidGasPrice({ baseFeePerGas: [], reward: [] })).toBeNull()
  })
})

describe("actionGasUnits", () => {
  it("adds each approval the review plans to the action's own gas", () => {
    const steps = [{ kind: "approve" }, { kind: "signature" }, { kind: "transaction" }]
    expect(approvalCount(steps)).toBe(1)
    expect(actionGasUnits("lend-deposit", { walletSteps: steps })).toBe(ACTION_GAS_UNITS["lend-deposit"] + 60_000)
    expect(actionGasUnits("umbrella-stake", { walletSteps: [{ kind: "approve" }] })).toBe(ACTION_GAS_UNITS["umbrella-stake"] + 130_000)
  })

  it("counts the calls a batched window holds: approvals, both position manager calls and the batch itself", async () => {
    const { walletWindows } = await import("@/app/lib/routers/wallet-steps")
    const firstDeposit = walletWindows(
      [{ kind: "approve", purpose: "manager" }, { kind: "approve", token: "0x00000000000000000000000000000000000000e1" }, { kind: "transaction" }],
      "atomic",
    )
    expect(firstDeposit).toHaveLength(1)
    // The manager's approval, the token's, and the manager's revocation after the call.
    expect(approvalCount(firstDeposit)).toBe(3)
    expect(actionGasUnits("lend-deposit", { walletSteps: firstDeposit })).toBe(ACTION_GAS_UNITS["lend-deposit"] + 3 * 60_000 + BATCH_OVERHEAD_GAS_UNITS)
    expect(actionGasUnits("lend-deposit", { walletSteps: [{ kind: "transaction" }] })).toBe(ACTION_GAS_UNITS["lend-deposit"])
  })

  it("counts ETH wrapped before a swap as one more call", () => {
    expect(approvalCount([{ kind: "transaction", purpose: "wrap" }, { kind: "approve" }, { kind: "signature" }, { kind: "transaction" }])).toBe(2)
    // A pledge sent first is part of the action's own figure.
    expect(approvalCount([{ kind: "transaction", purpose: "pledge" }, { kind: "transaction" }])).toBe(0)
  })

  it("prefers the simulated gas over the usual figure", () => {
    expect(actionGasUnits("loop-open", { gasUnits: 2_100_000 })).toBe(2_100_000)
    expect(actionGasUnits("loop-open", { gasUnits: 0 })).toBe(ACTION_GAS_UNITS["loop-open"])
  })

  it("takes the live gas of every call the wallet is sent as the whole figure, the usual one only without it", () => {
    const firstDeposit = [{ kind: "approve" }, { kind: "transaction", batched: true }]
    expect(actionGasUnits("lend-deposit", { walletSteps: firstDeposit, gasUnits: 400_000, liveGasUnits: 612_000 })).toBe(612_000)
    expect(actionGasUnits("lend-deposit", { walletSteps: firstDeposit, liveGasUnits: null })).toBe(ACTION_GAS_UNITS["lend-deposit"] + 60_000 + BATCH_OVERHEAD_GAS_UNITS)
    expect(actionGasUnits("lend-deposit", { liveGasUnits: 0 })).toBe(ACTION_GAS_UNITS["lend-deposit"])
    expect(actionGasUnits("lend-deposit", { liveGasUnits: Number.NaN })).toBe(ACTION_GAS_UNITS["lend-deposit"])
  })

  it("puts a real Sepolia deposit near what it cost on chain", () => {
    // 0.000547 ETH paid at 0.99 gwei.
    const eth = (actionGasUnits("lend-deposit") * 0.99e9) / 1e18
    expect(eth).toBeGreaterThan(0.0005)
    expect(eth).toBeLessThan(0.0006)
  })
})

describe("sendsTransaction", () => {
  it("is true for a plan that sends a transaction, inside a batched window too, and false for a signed order", () => {
    expect(sendsTransaction([{ kind: "approve" }, { kind: "transaction" }])).toBe(true)
    expect(sendsTransaction([{ kind: "batch", setup: [{ kind: "transaction", purpose: "wrap" }] }])).toBe(true)
    expect(sendsTransaction([{ kind: "approve" }, { kind: "signature" }])).toBe(false)
    expect(sendsTransaction(undefined)).toBe(false)
  })
})
