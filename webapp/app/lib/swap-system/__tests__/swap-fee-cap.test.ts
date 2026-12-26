import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({ connectedBorrowWallet: vi.fn() }))

const { MAX_FEE_BPS, feeBpsOf } = await import("../use-swap-session")

describe("the swap's front-end fee", () => {
  it("is never above the routers' cap", () => {
    expect(MAX_FEE_BPS).toBe(25)
    expect(feeBpsOf(15)).toBe(15)
    expect(feeBpsOf(25)).toBe(25)
    expect(feeBpsOf(26)).toBe(25)
    expect(feeBpsOf(9_999)).toBe(25)
  })

  it("is whole basis points, never below zero or unreadable", () => {
    expect(feeBpsOf(12.9)).toBe(12)
    expect(feeBpsOf(-5)).toBe(0)
    expect(feeBpsOf(Number.NaN)).toBe(0)
  })
})
