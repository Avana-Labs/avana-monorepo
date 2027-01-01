// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

const chain = vi.hoisted(() => ({ balance: 0n, nodeTip: 300_000_000n }))

vi.mock("@/app/lib/web3/chain-rpc-url", () => ({ chainRpcUrl: () => "rpc" }))
vi.mock("@/app/lib/network-mode/client", async (original) => ({
  ...(await original<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => false,
}))
vi.mock("@/app/lib/prices/token-prices-context", async (original) => ({
  ...(await original<typeof import("@/app/lib/prices/token-prices-context")>()),
  useCanonicalPriceFor: () => (symbol: string) => (symbol === "ETH" ? 3_000 : null),
}))
vi.mock("@/app/lib/chain/public-client", async (original) => ({
  ...(await original<typeof import("@/app/lib/chain/public-client")>()),
  chainPublicClient: () => ({
    // Base fee 0.001 gwei, recent tips near nothing: the node suggests 0.3 gwei, as the wallet then pays.
    getFeeHistory: async () => ({ baseFeePerGas: [1_000_000n, 1_000_000n], reward: [[1_000n]] }),
    estimateMaxPriorityFeePerGas: async () => chain.nodeTip,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 0n, maxPriorityFeePerGas: 0n }),
  }),
}))
vi.mock("wagmi/actions", () => ({
  getAccount: () => ({ status: "connected", address: "0x00000000000000000000000000000000000000a1" }),
  watchAccount: () => () => undefined,
}))
vi.mock("@/app/lib/web3/web3-provider", () => ({ wagmiConfig: {} }))
vi.mock("@/app/lib/chain/shared-reads", () => ({
  sharedReader: () => ({ getBalance: async () => chain.balance }),
  onActionMined: () => () => undefined,
  onReadsDue: () => () => undefined,
}))

import { useEthShortfall, useNetworkCost } from "../network-cost"

// The gas read loads the chain read client on first use; loaded here, so its first load does not eat the waits below.
beforeAll(async () => {
  await import("@/app/lib/chain/public-client")
})
afterEach(() => window.localStorage.clear())

describe("useEthShortfall", () => {
  // The review asked 0.0066 ETH of gas from a wallet holding 0.0049, and only the wallet said so.
  it("is true when the wallet's ETH is under the estimated gas plus the ETH sent, false when it covers both", async () => {
    // 3,000,000 gas at 0.301 gwei: 0.000903 ETH.
    const cost = renderHook(() => useNetworkCost("loop-open"))
    await waitFor(() => expect(cost.result.current?.eth).toBeCloseTo(0.000903, 9))

    chain.balance = 500_000_000_000_000n
    const short = renderHook(() => useEthShortfall("loop-open"))
    await waitFor(() => expect(short.result.current).toBe(true))

    chain.balance = 2_000_000_000_000_000n
    const covered = renderHook(() => useEthShortfall("loop-open"))
    await waitFor(() => expect(covered.result.current).toBe(false))
    // The same wallet selling 0.0015 ETH as well no longer covers it.
    const selling = renderHook(() => useEthShortfall("loop-open", { ethValue: 0.0015 }))
    await waitFor(() => expect(selling.result.current).toBe(true))
  })

  it("is false without an action", () => {
    expect(renderHook(() => useEthShortfall(undefined)).result.current).toBe(false)
  })
})
