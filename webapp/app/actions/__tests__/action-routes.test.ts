// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest"
import { parseActionHref } from "@/app/components/action-page/action-sheet-link"
import {
  ACTION_ADDRESSES,
  ACTION_DESCRIPTORS,
  actionOfHref,
  actionOfWord,
  actionPagePath,
  isValidAction,
  resolveActionCloseHref,
} from "@/app/lib/action-system/contracts"
import { resetActionLinksForTests } from "@/app/lib/action-system/action-links"

afterEach(() => resetActionLinksForTests())

const ACTION_ROUTES = [
  ["borrow", "borrow", "/borrow/borrow", "/actions/borrow"],
  ["borrow", "repay", "/borrow/repay", "/actions/repay"],
  ["borrow", "supply", "/borrow/pledge", "/actions/pledge"],
  ["borrow", "remove", "/borrow/remove", "/actions/remove"],
  ["borrow", "claim", "/borrow/collect", "/actions/collect"],
  ["lend", "deposit", "/earn/deposit", "/actions/deposit"],
  ["lend", "withdraw", "/earn/withdraw", "/actions/withdraw"],
  ["loop", "loop", "/loop/open", "/actions/loop"],
  ["loop", "deleverage", "/loop/deleverage", "/actions/deleverage"],
  ["loop", "close", "/loop/close", "/actions/close"],
  ["rewards", "claim", "/rewards/redeem", "/actions/redeem"],
] as const

describe("action routes", () => {
  it("closes Loop actions back to /loop unless a safe return is given", () => {
    expect(resolveActionCloseHref("loop")).toBe("/loop")
    expect(resolveActionCloseHref("loop", "/loop/markets/v4-usdc-usdt")).toBe("/loop/markets/v4-usdc-usdt")
    expect(resolveActionCloseHref("loop", "https://evil.example")).toBe("/loop")
    expect(isValidAction("loop", "multiply")).toBe(false)
  })

  it.each(ACTION_ROUTES)("gives %s/%s the one address %s, which reads back to it (and its old %s too)", (product, kind, address, old) => {
    expect(actionPagePath(product, kind)).toBe(address)
    const href = actionPagePath(product, kind, { amount: "5", return: "/borrow" })
    expect(href).toBe(`${address}?amount=5`)
    expect(actionOfHref(address)).toEqual({ product, kind })
    expect(actionOfHref(`${address}/`)).toEqual({ product, kind })
    expect(actionOfHref(old)).toEqual({ product, kind })
    expect(parseActionHref(href)).toMatchObject({ product, kind })
    expect(parseActionHref(href)?.query.get("return")).toBe("/borrow")
    expect(parseActionHref(href)?.query.get("amount")).toBe("5")
  })

  it("has exactly one old address for every action the app describes", () => {
    const described = Object.values(ACTION_DESCRIPTORS).flatMap((kinds) => Object.values(kinds).map(({ product, kind }) => `${product}/${kind}`))
    const addressed = Object.values(ACTION_ADDRESSES).map(({ product, kind }) => `${product}/${kind}`)
    expect(addressed.toSorted()).toEqual(described.toSorted())
    expect(new Set(addressed).size).toBe(addressed.length)
    expect(ACTION_ROUTES.map(([product, kind]) => `${product}/${kind}`).toSorted()).toEqual(described.toSorted())
  })

  it("reads no action from any other address", () => {
    for (const word of ["supply", "claim", "swap", "multiply", "umbrella", "lend", "constructor", "toString", ""]) expect(actionOfWord(word), word).toBeNull()
    for (const href of ["/actions", "/actions/", "/actions/borrow/borrow", "/actions/lend/deposit", "/borrow", "/x/actions/borrow", "https://evil.example/actions/borrow", "/earn/sepolia/usdc", null, undefined])
      expect(actionOfHref(href), String(href)).toBeNull()
  })
})
