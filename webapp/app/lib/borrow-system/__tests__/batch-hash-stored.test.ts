// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => null }))

import { viemRouterWallet } from "../chain-execution-viem"
import { followSend, resetHeldSends, tieSend } from "@/app/lib/routers/held-send"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"

const address = "0x0000000000000000000000000000000000000001"
const found = `0x${"12".repeat(32)}` as const
const stored = () => JSON.parse(window.localStorage.getItem("avana.sends-in-flight") ?? "[]") as { hash?: string; batchId?: string }[]

afterEach(() => {
  resetHeldSends()
  resetChainProgress()
  vi.useRealTimers()
})

describe("a followed batch after a reload", () => {
  it("stores its hash as soon as the chain lists it, long before the long wait ends", async () => {
    vi.useFakeTimers()
    window.history.pushState({}, "", "/borrow/usdc")
    let finish: (value: { status: string; receipts: unknown[] }) => void = () => {}
    const waitForCallsStatus = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    const client = { account: { address }, chain: { id: 11155111 }, waitForCallsStatus } as never
    const landed = followSend((follower) => {
      tieSend({ batchId: "b" }, follower)
      return viemRouterWallet(client, 11155111, "atomic").batch!.waitForCalls!("b")
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(stored()).toEqual([expect.objectContaining({ batchId: "b" })])
    expect(stored()[0]).not.toHaveProperty("hash")
    // The pending view finds the batch's transaction a moment after the wallet answered.
    await vi.advanceTimersByTimeAsync(1_500)
    reportChainProgress({ hash: found, chainId: 11155111 })
    expect(stored()).toEqual([expect.objectContaining({ batchId: "b", hash: found })])
    finish({ status: "success", receipts: [{ transactionHash: found, blockNumber: 9n }] })
    await expect(landed).resolves.toEqual({ status: "success", hashes: [found] })
    expect(stored()).toEqual([])
  })
})
