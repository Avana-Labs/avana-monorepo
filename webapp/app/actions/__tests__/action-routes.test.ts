// @vitest-environment jsdom

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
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
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match"
import { matchHas, prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination"

afterEach(() => resetActionLinksForTests())

const ACTION_ROUTES = [
  ["borrow", "borrow", "/borrow/borrow", "/actions/borrow"],
  ["borrow", "repay", "/borrow/repay", "/actions/repay"],
  ["borrow", "supply", "/borrow/pledge", "/actions/pledge"],
  ["borrow", "remove", "/borrow/remove", "/actions/remove"],
  ["borrow", "claim", "/borrow/collect", "/actions/collect"],
  ["lend", "deposit", "/earn/deposit", "/actions/deposit"],
  ["lend", "withdraw", "/earn/withdraw", "/actions/withdraw"],
  ["loop", "loop", "/leverage/open", "/actions/loop"],
  ["loop", "deleverage", "/leverage/deleverage", "/actions/deleverage"],
  ["loop", "close", "/leverage/close", "/actions/close"],
  ["rewards", "claim", "/rewards/redeem", "/actions/redeem"],
] as const

describe("action routes", () => {
  it("closes Leverage actions back to /leverage unless a safe return is given", () => {
    expect(resolveActionCloseHref("loop")).toBe("/leverage")
    expect(resolveActionCloseHref("loop", "/leverage/markets/v4-usdc-usdt")).toBe("/leverage/markets/v4-usdc-usdt")
    expect(resolveActionCloseHref("loop", "https://evil.example")).toBe("/leverage")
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

describe("the rewrites that serve an action at its market page's address", () => {
  const config = readFileSync(resolve(__dirname, "../../../next.config.mjs"), "utf8")
  const words = Object.fromEntries([...config.matchAll(/^\s+(borrow|earn|leverage): "([a-z|]+)",$/gm)].map(([, page, list]) => [page!, list!]))
  const block = config.slice(config.indexOf("const ACTION_MARKET_PAGES"), config.indexOf("const nextConfig"))
  const rules = [...block.matchAll(/^\s+"(\/[^"]+)": "([^"]+)",$/gm)].map(([, source, page]) => ({
    source: source!,
    has: [{ type: "query" as const, key: "action", value: `(?<word>${words[page!.split("&")[0]!]})` }],
    destination: `/actions/:word?__page=${page}`,
  }))

  /** The action route's path and query for an address, or null when the market page serves it. */
  function served(href: string) {
    const url = new URL(href, "https://avana.local")
    const query = Object.fromEntries(url.searchParams)
    for (const rule of rules) {
      const params = getPathMatch(rule.source, { removeUnnamedParams: true, strict: true })(url.pathname)
      const has = params && matchHas({ headers: {}, cookies: {} } as never, query, rule.has, [])
      if (!params || !has) continue
      const { parsedDestination } = prepareDestination({ appendParamsToQuery: false, destination: rule.destination, params: { ...params, ...has }, query })
      return { path: parsedDestination.pathname, query: parsedDestination.query }
    }
    return null
  }

  it("serves the action route with ?action=, the market page's own segments kept for it", () => {
    expect(rules).toHaveLength(4)
    expect(served("/borrow/sepolia/collateral/uniswap-v3-stable/usdc-usdt-0.01?action=borrow&range=custom-0.99-1.01")).toEqual({
      path: "/actions/borrow",
      query: { action: "borrow", range: "custom-0.99-1.01", __page: "borrow", __kind: "pool", __network: "sepolia", __a: "uniswap-v3-stable", __b: "usdc-usdt-0.01" },
    })
    expect(served("/leverage/sepolia/uniswap-v4-dynamic-stable/usdc-usdt?borrow=usdc&action=close&position=2")?.query).toMatchObject({ borrow: "usdc", position: "2", __kind: "loop" })
    expect(served("/earn/sandbox/usdc?action=deposit")?.query).toMatchObject({ __kind: "earn", __a: "usdc" })
    expect(served("/borrow/sepolia/borrowable/uniswap-v3-stable/gho?action=borrow")?.query).toMatchObject({ __kind: "asset", __b: "gho" })
  })

  it("leaves the market page itself, and an action word that page has not, to the market page", () => {
    for (const href of [
      "/borrow/sepolia/collateral/uniswap-v3-stable/usdc-usdt-0.01",
      "/borrow/sepolia/collateral/uniswap-v3-stable/usdc-usdt-0.01?tab=risk",
      "/earn/sepolia/usdc?action=repay",
      "/earn/sepolia/usdc?action=depositx",
      "/earn/mainnet/usdc?action=deposit",
      "/leverage/sepolia/uniswap-v4-dynamic-stable/usdc-usdt?borrow=usdc",
      // The Leverage page's old address serves nothing: it is "Page not found".
      "/loop/sepolia/uniswap-v4-dynamic-stable/usdc-usdt?borrow=usdc&action=close&position=2",
    ])
      expect(served(href), href).toBeNull()
  })
})
