import { describe, expect, it } from "vitest"
import {
  actionPagePath,
  getActionDescriptor,
  isValidAction,
  resolveActionCloseHref,
} from "@/app/lib/action-system/contracts"

const ACTION_ROUTES = [
  ["borrow", "borrow"],
  ["borrow", "repay"],
  ["borrow", "supply"],
  ["borrow", "remove"],
  ["borrow", "claim"],
  ["lend", "deposit"],
  ["lend", "withdraw"],
  ["loop", "loop"],
  ["loop", "deleverage"],
  ["loop", "close"],
  ["rewards", "claim"],
] as const

describe("action routes", () => {
  it("closes Loop actions back to /loop unless a safe return is given", () => {
    expect(resolveActionCloseHref("loop")).toBe("/loop")
    expect(resolveActionCloseHref("loop", "/loop/markets/v4-usdc-usdt")).toBe("/loop/markets/v4-usdc-usdt")
    expect(resolveActionCloseHref("loop", "https://evil.example")).toBe("/loop")
    expect(isValidAction("loop", "multiply")).toBe(false)
  })

  it.each(ACTION_ROUTES)("registers descriptor for %s/%s", (product, kind) => {
    const descriptor = getActionDescriptor(product, kind)
    expect(descriptor.title.length).toBeGreaterThan(0)
    expect(descriptor.primaryVerb.length).toBeGreaterThan(0)
  })

  it.each(ACTION_ROUTES)("builds route path for %s/%s", (product, kind) => {
    expect(actionPagePath(product, kind)).toBe(`/actions/${product}/${kind}`)
    expect(actionPagePath(product, kind, { asset: "usdc", return: "/borrow" })).toContain("asset=usdc")
    expect(actionPagePath(product, kind, { asset: "usdc", return: "/borrow" })).toContain("return=%2Fborrow")
  })
})
