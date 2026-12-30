import { describe, expect, it, vi } from "vitest"
import { pairSwapFeeBps } from "@/app/lib/swap-system/swap-labels"

vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({ connectedBorrowWallet: vi.fn() }))

const { feeBpsOf } = await import("../use-swap-session")

describe("the fee rate a pair is quoted at", () => {
  it("is none on a wrap or an unwrap, the front-end rate on any other swap", () => {
    expect(pairSwapFeeBps("ETH", "WETH", 10)).toBe(0)
    expect(pairSwapFeeBps("weth", "eth", 10)).toBe(0)
    expect(pairSwapFeeBps("ETH", "USDC", 10)).toBe(10)
    expect(pairSwapFeeBps("WETH", "GHO", 10)).toBe(10)
    expect(pairSwapFeeBps(undefined, "WETH", 10)).toBe(10)
  })

  it("is the whole bps the swap routers take, so a member's 9.8 is estimated as the 9 the quote charges", () => {
    expect(pairSwapFeeBps("USDC", "USDT", 9.8)).toBe(9)
    expect(pairSwapFeeBps("USDC", "USDT", 9.8)).toBe(feeBpsOf(9.8))
    expect(pairSwapFeeBps("USDC", "USDT", -1)).toBe(0)
    expect(pairSwapFeeBps("USDC", "USDT", Number.NaN)).toBe(0)
  })
})
