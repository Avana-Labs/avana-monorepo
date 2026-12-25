import { describe, expect, it } from "vitest"
import { parseActionHref } from "@/app/components/action-page/action-sheet-link"
import {
  ACTION_ADDRESSES,
  ACTION_DESCRIPTORS,
  actionOfHref,
  actionOfWord,
  actionPagePath,
  getActionDescriptor,
  isValidAction,
  resolveActionCloseHref,
} from "@/app/lib/action-system/contracts"

const ACTION_ROUTES = [
  ["borrow", "borrow", "/actions/borrow"],
  ["borrow", "repay", "/actions/repay"],
  ["borrow", "supply", "/actions/pledge"],
  ["borrow", "remove", "/actions/remove"],
  ["borrow", "claim", "/actions/collect"],
  ["lend", "deposit", "/actions/deposit"],
  ["lend", "withdraw", "/actions/withdraw"],
  ["loop", "loop", "/actions/loop"],
  ["loop", "deleverage", "/actions/deleverage"],
  ["loop", "close", "/actions/close"],
  ["rewards", "claim", "/actions/redeem"],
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

  it.each(ACTION_ROUTES)("gives %s/%s the one address %s, which reads back to it", (product, kind, address) => {
    expect(actionPagePath(product, kind)).toBe(address)
    const href = actionPagePath(product, kind, { asset: "usdc", return: "/borrow" })
    expect(href).toBe(`${address}?asset=usdc&return=%2Fborrow`)
    expect(actionOfHref(address)).toEqual({ product, kind })
    expect(actionOfHref(`${address}/`)).toEqual({ product, kind })
    expect(parseActionHref(href)).toMatchObject({ product, kind })
    expect(parseActionHref(href)?.query.get("return")).toBe("/borrow")
  })

  it("has exactly one address for every action the app describes", () => {
    const described = Object.values(ACTION_DESCRIPTORS).flatMap((kinds) => Object.values(kinds).map(({ product, kind }) => `${product}/${kind}`))
    const addressed = Object.values(ACTION_ADDRESSES).map(({ product, kind }) => `${product}/${kind}`)
    expect(addressed.toSorted()).toEqual(described.toSorted())
    expect(new Set(addressed).size).toBe(addressed.length)
    expect(ACTION_ROUTES.map(([product, kind]) => `${product}/${kind}`).toSorted()).toEqual(described.toSorted())
  })

  it("reads no action from any other address", () => {
    for (const word of ["supply", "claim", "swap", "multiply", "umbrella", "lend", "constructor", "toString", ""]) expect(actionOfWord(word), word).toBeNull()
    for (const href of ["/actions", "/actions/", "/actions/borrow/borrow", "/actions/lend/deposit", "/borrow", "/x/actions/borrow", "https://evil.example/actions/borrow", null, undefined])
      expect(actionOfHref(href), String(href)).toBeNull()
  })
})
