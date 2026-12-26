// @vitest-environment jsdom

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { marketAddressEntries, type MarketAddressKind } from "@/app/lib/market-address/book"
import { actionOfHref, actionPagePath } from "@/app/lib/action-system/contracts"
import { ACTION_WORDS, readActionAddress } from "@/app/lib/action-system/action-words"
import {
  actionLinkState,
  actionSlugOf,
  actionSlugTarget,
  keepActionLinkState,
  readableOldActionHref,
  resetActionLinksForTests,
  resolveActionLink,
} from "@/app/lib/action-system/action-links"
import { currentHref } from "@/app/lib/stored-links"

afterEach(() => {
  resetActionLinksForTests()
  window.sessionStorage.clear()
})

const PRODUCT = { earn: "lend", asset: "borrow", pool: "borrow", loop: "loop" } as const
const networkOf = (path: string) => path.split("/")[2] as "sandbox" | "sepolia"

describe("pool names in action addresses", () => {
  it("names every market the book holds on both networks, and reads each name back to that market's pool", () => {
    const entries = marketAddressEntries()
    expect(entries.some((entry) => networkOf(entry.path) === "sandbox")).toBe(true)
    expect(entries.some((entry) => networkOf(entry.path) === "sepolia")).toBe(true)
    for (const { kind, id, path } of entries) {
      const slug = actionSlugOf(kind, id)
      expect(slug, `${kind}:${id}`).toMatch(/^[a-z0-9][a-z0-9.-]*$/)
      const target = actionSlugTarget(PRODUCT[kind], networkOf(path), slug!)
      expect(target?.kind, `${kind}:${id}`).toBe(kind)
      expect(target?.path, `${kind}:${id}`).toBe(path.toLowerCase())
      expect(target?.ids, `${kind}:${id}`).toContain(id)
    }
  })

  it("gives two pools of one network one name only when they are one pool's bands", () => {
    const seen = new Map<string, string>()
    for (const { kind, id, path } of marketAddressEntries()) {
      const key = `${PRODUCT[kind]}:${networkOf(path)}:${actionSlugOf(kind, id)}`
      const page = `${kind}:${path.toLowerCase()}`
      expect(seen.get(key) ?? page, key).toBe(page)
      seen.set(key, page)
    }
  })

  it("is the pair or token alone, with the Spoke's version only where two Spokes list it", () => {
    const cases: Array<[MarketAddressKind, string, string]> = [
      ["earn", "sepolia-ethereum-usdc", "usdc"],
      ["earn", "gho", "gho"],
      ["loop", "sepolia-market-3-39--gho", "usdc-weth"],
      ["loop", "eth-usdt--usdt", "eth-usdt"],
      ["pool", "sepolia-market-4-15", "gho-usdc-v2"],
      ["pool", "sepolia-market-3-37", "gho-usdc-v4"],
      ["pool", "sepolia-market-3-129", "gho-usdc-v4"],
      ["pool", "sepolia-market-3-118", "gho-usdc-0.01-v4"],
      ["pool", "sepolia-market-1-104", "gho-usdc-0.01-v3"],
      ["pool", "uni-v3-stable-usdc-usdt", "usdc-usdt-v3"],
      ["pool", "curve-stable-usdc-usdt", "usdc-usdt-curve"],
      ["pool", "orca-stable-usdc-usdt", "usdc-usdt-orca"],
      ["pool", "meteora-dlmm-jitosol-sol", "jitosol-sol-meteora-dlmm"],
      ["pool", "meteora-damm-v2-jitosol-sol", "jitosol-sol-meteora-damm-v2"],
      ["asset", "sepolia-uniswap-v4-stable-ethereum-gho", "gho-v4-stable"],
      ["asset", "sepolia-uniswap-v2-volatile-ethereum-gho", "gho-v2-volatile"],
    ]
    for (const [kind, id, slug] of cases) expect(actionSlugOf(kind, id), `${kind}:${id}`).toBe(slug)
  })
})

describe("action addresses", () => {
  it.each([
    ["borrow", "supply", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc-v4/pledge"],
    ["borrow", "pledge", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc-v4/pledge"],
    ["borrow", "borrow", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc-v4/borrow"],
    ["borrow", "repay", { market: "sepolia-market-3-118", debt: "debt:11155111:3:118:0" }, "/borrow/gho-usdc-0.01-v4/repay"],
    ["borrow", "remove", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc-v4/remove"],
    ["borrow", "claim", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc-v4/collect"],
    ["borrow", "borrow", { asset: "sepolia-uniswap-v4-stable-ethereum-gho" }, "/borrow/gho-v4-stable/borrow"],
    ["lend", "deposit", { market: "sepolia-ethereum-usdc" }, "/earn/usdc/deposit"],
    ["lend", "withdraw", { market: "sepolia-ethereum-usdc", amount: "5" }, "/earn/usdc/withdraw?amount=5"],
    ["loop", "loop", { market: "sepolia-market-3-39--gho" }, "/loop/usdc-weth/open"],
    ["loop", "loop", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63" }, "/loop/usdc-weth/increase"],
    ["loop", "deleverage", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63" }, "/loop/usdc-weth/deleverage"],
    ["loop", "close", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63" }, "/loop/usdc-weth/close"],
    ["rewards", "claim", { return: "/rewards?tab=quests" }, "/rewards/redeem"],
    ["lend", "deposit", {}, "/earn/deposit"],
    ["borrow", "supply", {}, "/borrow/pledge"],
    ["loop", "loop", {}, "/loop/open"],
  ] as const)("%s/%s %j opens at %s, and reads back to that action", (product, kind, params, href) => {
    expect(actionPagePath(product, kind, { ...params })).toBe(href)
    expect(actionOfHref(href)).toEqual({ product, kind: kind === "pledge" ? "supply" : kind })
    expect(readActionAddress(href)).toMatchObject({ product })
  })

  it("keeps the ids and the page it came from out of the address, for the page it opens", () => {
    const href = actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" })
    expect(href).toBe("/loop/usdc-weth/close")
    expect(actionLinkState(href)).toEqual({ market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" })
    const opened = resolveActionLink(href, "sepolia")
    expect(opened && Object.fromEntries(opened.query)).toEqual({ market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" })
  })

  it("adds an ordinal only for a second position on one pool", () => {
    const close = (position: string) => actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position })
    expect(close("p-a")).toBe("/loop/usdc-weth/close")
    expect(close("p-b")).toBe("/loop/usdc-weth/close/2")
    expect(close("p-a")).toBe("/loop/usdc-weth/close")
    expect(actionLinkState("/loop/usdc-weth/close/2")?.position).toBe("p-b")
    expect(readActionAddress("/loop/usdc-weth/close/2")).toMatchObject({ slug: "usdc-weth", ordinal: 2, kind: "close" })
    // A link to the pool alone opens the position already linked there.
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", return: "/loop" })).toBe("/loop/usdc-weth/close")
    expect(actionLinkState("/loop/usdc-weth/close")).toMatchObject({ position: "p-a", return: "/loop" })
  })

  it("opens a pool from its name on the network the switch is on when no link names it", () => {
    expect(Object.fromEntries(resolveActionLink("/earn/usdc/deposit?amount=10", "sepolia")!.query)).toEqual({ market: "sepolia-ethereum-usdc", amount: "10" })
    expect(Object.fromEntries(resolveActionLink("/earn/usdc/deposit", "sandbox")!.query)).toEqual({ market: "usdc" })
    expect(Object.fromEntries(resolveActionLink("/borrow/gho-v4-stable/borrow", "sepolia")!.query)).toEqual({ asset: "sepolia-uniswap-v4-stable-ethereum-gho" })
    expect(Object.fromEntries(resolveActionLink("/loop/eth-usdt/close", "sandbox")!.query)).toEqual({ market: "eth-usdt--usdt" })
  })

  it("opens again after a reload on the ids the tab kept", () => {
    keepActionLinkState("/borrow/gho-usdc-0.01-v4/repay", { market: "sepolia-market-3-118", debt: "d1" })
    resetActionLinksForTests()
    expect(actionLinkState("/borrow/gho-usdc-0.01-v4/repay")).toEqual({ market: "sepolia-market-3-118", debt: "d1" })
  })

  it("reads no action from a market page or any other address", () => {
    for (const href of [
      "/earn/sepolia/usdc",
      "/borrow/sepolia/collateral/uniswap-v4-stable/gho-usdc-0.01",
      "/borrow/sepolia/borrowable/uniswap-v4-stable/gho",
      "/loop/sepolia/uniswap-v4-loop-blue-chip/usdc-weth?borrow=gho",
      "/borrow",
      "/rewards",
      "/rewards/x/redeem",
      "/loop/usdc-weth/close/1",
      "/loop/usdc-weth/close/x",
      "/earn/usdc/repay",
      "/umbrella/gho/stake",
    ])
      expect(readActionAddress(href), href).toBeNull()
  })
})

describe("old action links", () => {
  it.each([
    [
      "deleverage",
      "?market=sepolia-market-3-39--gho&position=loop%3A11155111%3A40%3A0xaa63&return=%2Fportfolio%3Ftab%3Dloop",
      "/loop/usdc-weth/deleverage",
      { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" },
    ],
    [
      "repay",
      "?market=sepolia-market-3-118&debt=debt%3A11155111%3A3%3A118%3A0&return=%2Fportfolio",
      "/borrow/gho-usdc-0.01-v4/repay",
      { market: "sepolia-market-3-118", debt: "debt:11155111:3:118:0", return: "/portfolio" },
    ],
    ["deposit", "?market=sepolia-ethereum-usdc&amount=100", "/earn/usdc/deposit?amount=100", { market: "sepolia-ethereum-usdc" }],
    ["deposit", "?asset=usdc&amount=100", "/earn/usdc/deposit?amount=100", { asset: "usdc" }],
    ["redeem", "?return=%2Frewards", "/rewards/redeem", { return: "/rewards" }],
    ["pledge", "", "/borrow/pledge", null],
  ] as const)("/actions/%s%s opens at %s", (word, query, href, state) => {
    const action = actionOfHref(`/actions/${word}`)!
    expect(readableOldActionHref(action.product, action.kind, new URLSearchParams(query))).toBe(href)
    expect(actionLinkState(href)).toEqual(state)
    // A link saved with the old address (a notification) opens the same way.
    resetActionLinksForTests()
    expect(currentHref(`/actions/${word}${query}`)).toBe(href)
  })
})

describe("the routes that serve action addresses", () => {
  it("match each page's action words", () => {
    const config = readFileSync(resolve(__dirname, "../../../../next.config.mjs"), "utf8")
    const words = { borrow: ACTION_WORDS.borrow, earn: ACTION_WORDS.lend, loop: ACTION_WORDS.loop }
    for (const [page, table] of Object.entries(words)) expect(config).toContain(`${page}: "${Object.keys(table).join("|")}"`)
    expect(config).toContain(`"/rewards/:word(${Object.keys(ACTION_WORDS.rewards).join("|")})"`)
  })
})
