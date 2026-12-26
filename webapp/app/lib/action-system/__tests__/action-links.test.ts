// @vitest-environment jsdom

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { marketAddressEntries, type MarketAddressKind } from "@/app/lib/market-address/book"
import { actionOfHref, actionPagePath } from "@/app/lib/action-system/contracts"
import { ACTION_WORDS, readActionAddress } from "@/app/lib/action-system/action-words"
import {
  actionBandAt,
  actionLinkState,
  actionSlugOf,
  actionSlugTarget,
  keepActionLinkState,
  readableOldActionHref,
  replaceActionAddress,
  resetActionLinksForTests,
  resolveActionLink,
  setActionLinkScope,
  subscribeActionLinkScope,
} from "@/app/lib/action-system/action-links"
import { openedActionsHere } from "@/app/lib/action-system/opened-from-app"
import { currentHref } from "@/app/lib/stored-links"

afterEach(() => {
  resetActionLinksForTests()
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/")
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

  it("is the pair or token alone, the newest Uniswap version keeping it where two Spokes list it", () => {
    const cases: Array<[MarketAddressKind, string, string]> = [
      ["earn", "sepolia-ethereum-usdc", "usdc"],
      ["earn", "gho", "gho"],
      ["loop", "sepolia-market-3-39--gho", "usdc-weth"],
      ["loop", "eth-usdt--usdt", "eth-usdt"],
      ["pool", "sepolia-market-4-15", "gho-usdc-v2"],
      ["pool", "sepolia-market-3-37", "gho-usdc"],
      ["pool", "sepolia-market-3-129", "gho-usdc"],
      ["pool", "sepolia-market-3-118", "gho-usdc-0.01"],
      ["pool", "sepolia-market-1-104", "gho-usdc-0.01-v3"],
      ["pool", "uni-v3-stable-usdc-usdt", "usdc-usdt"],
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
    ["borrow", "supply", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc/pledge"],
    ["borrow", "pledge", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc/pledge"],
    ["borrow", "borrow", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc/borrow"],
    ["borrow", "repay", { market: "sepolia-market-3-118", debt: "debt:11155111:3:118:0" }, "/borrow/gho-usdc-0.01/repay/3"],
    ["borrow", "remove", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc/remove"],
    ["borrow", "claim", { market: "sepolia-market-3-37" }, "/borrow/gho-usdc/collect"],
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
    keepActionLinkState("/borrow/gho-usdc-0.01/repay", { market: "sepolia-market-3-118", debt: "d1" })
    resetActionLinksForTests()
    expect(actionLinkState("/borrow/gho-usdc-0.01/repay")).toEqual({ market: "sepolia-market-3-118", debt: "d1" })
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

describe("links to one pool's bands, nameless markets, and other wallets", () => {
  // sepolia-market-3-15, 3-16 and 3-118 are three bands of the v4 GHO / USDC 0.01 pool; its page opens on 3-15.
  it("gives each band of a pool its own address, each opening its own band", () => {
    const first = actionPagePath("borrow", "supply", { market: "sepolia-market-3-15" })
    const third = actionPagePath("borrow", "supply", { market: "sepolia-market-3-118" })
    expect(first).toBe("/borrow/gho-usdc-0.01/pledge")
    expect(third).toBe("/borrow/gho-usdc-0.01/pledge/3")
    expect(actionLinkState(first)?.market).toBe("sepolia-market-3-15")
    expect(actionLinkState(third)?.market).toBe("sepolia-market-3-118")
    // Written again in the same order, each keeps its address.
    expect(actionPagePath("borrow", "supply", { market: "sepolia-market-3-15" })).toBe(first)
  })

  it("gives one band the same ordinal in every tab, whatever order its links are met in", () => {
    const pledge = (market: string) => actionPagePath("borrow", "supply", { market })
    const once = ["sepolia-market-3-118", "sepolia-market-3-16", "sepolia-market-3-15"].map(pledge)
    resetActionLinksForTests()
    const again = ["sepolia-market-3-15", "sepolia-market-3-118", "sepolia-market-3-16"].map(pledge)
    expect(once).toEqual(["/borrow/gho-usdc-0.01/pledge/3", "/borrow/gho-usdc-0.01/pledge/2", "/borrow/gho-usdc-0.01/pledge"])
    expect(again).toEqual(["/borrow/gho-usdc-0.01/pledge", "/borrow/gho-usdc-0.01/pledge/3", "/borrow/gho-usdc-0.01/pledge/2"])
    expect(actionSlugTarget("borrow", "sepolia", "gho-usdc-0.01")?.ids).toEqual(["sepolia-market-3-15", "sepolia-market-3-16", "sepolia-market-3-118"])
  })

  it("opens a wallet's one position on a band at that band's address, never under a second ordinal", () => {
    const remove = (market: string, position?: string) =>
      actionPagePath("borrow", "remove", { market, ...(position ? { position } : {}), return: "/portfolio" })
    // The pool's own link first, then the position's: one position, one address.
    expect(remove("sepolia-market-3-15")).toBe("/borrow/gho-usdc-0.01/remove")
    expect(remove("sepolia-market-3-15", "nft-1")).toBe("/borrow/gho-usdc-0.01/remove")
    expect(actionLinkState("/borrow/gho-usdc-0.01/remove")).toMatchObject({ market: "sepolia-market-3-15", position: "nft-1" })
    expect(remove("sepolia-market-3-118")).toBe("/borrow/gho-usdc-0.01/remove/3")
    expect(remove("sepolia-market-3-118", "nft-2")).toBe("/borrow/gho-usdc-0.01/remove/3")
    // A second position on one band comes after every band's ordinal.
    expect(remove("sepolia-market-3-15", "nft-3")).toBe("/borrow/gho-usdc-0.01/remove/4")
    expect(actionLinkState("/borrow/gho-usdc-0.01/remove/4")?.position).toBe("nft-3")
    expect(actionLinkState("/borrow/gho-usdc-0.01/remove/3")?.position).toBe("nft-2")
  })

  it("opens a band's ordinal in a new tab on that band, and an ordinal past the bands on no position", () => {
    expect(Object.fromEntries(resolveActionLink("/borrow/gho-usdc-0.01/pledge/2", "sepolia")!.query)).toEqual({ market: "sepolia-market-3-16" })
    expect(Object.fromEntries(resolveActionLink("/borrow/gho-usdc-0.01/pledge/3", "sepolia")!.query)).toEqual({ market: "sepolia-market-3-118" })
    expect(Object.fromEntries(resolveActionLink("/borrow/gho-usdc-0.01/remove/4", "sepolia")!.query)).toEqual({})
    const target = actionSlugTarget("borrow", "sepolia", "gho-usdc-0.01")!
    expect([1, 2, 3, 4].map((n) => actionBandAt(target, n))).toEqual(["sepolia-market-3-15", "sepolia-market-3-16", "sepolia-market-3-118", null])
    expect(actionBandAt(actionSlugTarget("loop", "sepolia", "usdc-weth")!, 2)).toBeNull()
  })

  it("keeps a market the book cannot name in the query, never as an ordinal no route serves", () => {
    const one = actionPagePath("borrow", "supply", { market: "sepolia-market-9-1" })
    const two = actionPagePath("borrow", "supply", { market: "sepolia-market-9-2" })
    expect(one).toBe("/borrow/pledge?market=sepolia-market-9-1")
    expect(two).toBe("/borrow/pledge?market=sepolia-market-9-2")
    expect(readActionAddress(two)).toMatchObject({ product: "borrow", kind: "supply", slug: null, ordinal: null })
    resetActionLinksForTests()
    // Opened in a new tab, the query still names it.
    expect(resolveActionLink(two, "sepolia")!.query.get("market")).toBe("sepolia-market-9-2")
  })

  it("never opens a position under an ordinal this tab did not link", () => {
    expect(Object.fromEntries(resolveActionLink("/loop/usdc-weth/close/2", "sepolia")!.query)).toEqual({})
  })

  it("opens a pool by the name with its own version too", () => {
    expect(actionSlugTarget("borrow", "sepolia", "gho-usdc-v4")?.path).toBe(actionSlugTarget("borrow", "sepolia", "gho-usdc")?.path)
    expect(actionSlugTarget("borrow", "sepolia", "gho-usdc-v2")?.path).toBe("/borrow/sepolia/collateral/uniswap-v2-stable/gho-usdc")
  })

  it("reads a link kept for another wallet or network as no link, and forgets the ordinals on a wallet switch", () => {
    setActionLinkScope("ethereum-sepolia:0xaa")
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-a" })).toBe("/loop/usdc-weth/close")
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-b" })).toBe("/loop/usdc-weth/close/2")
    keepActionLinkState("/loop/usdc-weth/close/2", { market: "sepolia-market-3-39--gho", position: "p-b" })
    setActionLinkScope("ethereum-sepolia:0xbb")
    expect(actionLinkState("/loop/usdc-weth/close/2")).toBeNull()
    // The new wallet's first position is its first.
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-c" })).toBe("/loop/usdc-weth/close")
    setActionLinkScope("sandbox:0xaa")
    expect(actionLinkState("/loop/usdc-weth/close/2")).toBeNull()
    setActionLinkScope("ethereum-sepolia:0xaa")
    expect(actionLinkState("/loop/usdc-weth/close/2")?.position).toBe("p-b")
  })

  it("keeps a pool's link drawn before a sign-in on the same network, never one to a position or on another network", async () => {
    const heard = vi.fn()
    const stop = subscribeActionLinkScope(heard)
    setActionLinkScope("ethereum-sepolia:")
    const pledge = actionPagePath("borrow", "supply", { market: "sepolia-market-3-118", return: "/borrow" })
    const close = actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-a" })
    setActionLinkScope("ethereum-sepolia:0xaa")
    expect(actionLinkState(pledge)).toEqual({ market: "sepolia-market-3-118", return: "/borrow" })
    expect(actionLinkState(close)).toBeNull()
    setActionLinkScope("sandbox:0xaa")
    expect(actionLinkState(pledge)).toBeNull()
    await Promise.resolve()
    expect(heard).toHaveBeenCalledTimes(3)
    stop()
  })

  it("keeps the address a form writes in place, for a reload, as one opened in this tab", () => {
    window.history.replaceState(null, "", "/borrow/gho-usdc-0.01/remove")
    const next = actionPagePath("borrow", "remove", { market: "sepolia-market-3-118", return: "/portfolio" })
    replaceActionAddress(next)
    expect(window.location.pathname).toBe("/borrow/gho-usdc-0.01/remove/3")
    resetActionLinksForTests()
    expect(actionLinkState(next)).toEqual({ market: "sepolia-market-3-118", return: "/portfolio" })
    expect(openedActionsHere()).toContain("/borrow/gho-usdc-0.01/remove/3")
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
      "/borrow/gho-usdc-0.01/repay/3",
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
