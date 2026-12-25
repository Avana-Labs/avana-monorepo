import { describe, expect, it } from "vitest"
import { activeBandFor, frozenMarketRedirect, frozenRefuses } from "@/app/lib/borrow-system/frozen-bands"

// /actions/pledge?market=sepolia-market-3-104, an old band frozen after
// the 21 Dec relist, showed a normal Pledge form.
const POOL = "0x60aea616" + "0".repeat(56)
const docs = [
  { chainId: 11155111, slug: "sepolia-market-3-103", pool: POOL, kind: "full-range" as const, frozen: false },
  { chainId: 11155111, slug: "sepolia-market-3-104", pool: POOL, kind: "custom-range" as const, frozen: true },
  { chainId: 11155111, slug: "sepolia-market-3-136", pool: POOL.toUpperCase().replace("0X", "0x"), kind: "custom-range" as const, frozen: false },
  { chainId: 11155111, slug: "sepolia-market-3-6", pool: "0x67b6" + "0".repeat(60), kind: "custom-range" as const, frozen: true },
]

describe("frozen bands", () => {
  it("refuses new pledges, borrows and loops only; Remove, Repay, Collect, Deleverage and Close still work", () => {
    expect(["supply", "borrow"].every((kind) => frozenRefuses("borrow", kind))).toBe(true)
    expect(frozenRefuses("loop", "loop")).toBe(true)
    expect(["remove", "repay", "claim"].some((kind) => frozenRefuses("borrow", kind))).toBe(false)
    expect(["deleverage", "close"].some((kind) => frozenRefuses("loop", kind))).toBe(false)
    expect(frozenRefuses("lend", "deposit")).toBe(false)
  })

  it("moves a frozen band's pledge or loop link to its pool's active band of the same kind", () => {
    expect(activeBandFor("sepolia-market-3-104", docs)).toBe("sepolia-market-3-136")
    expect(activeBandFor("sepolia-market-3-103", docs)).toBeNull()
    expect(activeBandFor("sepolia-market-3-6", docs)).toBeNull()
    expect(frozenMarketRedirect("borrow", "supply", "sepolia-market-3-104", docs)).toBe("sepolia-market-3-136")
    // A Loop market is keyed by its pool's Full range band.
    expect(frozenMarketRedirect("loop", "loop", "sepolia-market-3-104--usdc", docs)).toBe("sepolia-market-3-103--usdc")
    // A borrow keeps its band (the collateral is there), and an exit is never moved.
    expect(frozenMarketRedirect("borrow", "borrow", "sepolia-market-3-104", docs)).toBeNull()
    expect(frozenMarketRedirect("borrow", "remove", "sepolia-market-3-104", docs)).toBeNull()
    expect(frozenMarketRedirect("loop", "close", "sepolia-market-3-104--usdc", docs)).toBeNull()
  })
})
