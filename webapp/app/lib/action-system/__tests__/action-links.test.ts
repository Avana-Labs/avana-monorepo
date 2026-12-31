// @vitest-environment jsdom

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { marketAddressEntries, type MarketAddressKind } from "@/app/lib/market-address/book"
import { actionOfHref, actionPagePath } from "@/app/lib/action-system/contracts"
import { ACTION_WORDS, readActionAddress } from "@/app/lib/action-system/action-words"
import {
  actionBandOfRange,
  actionLinkState,
  actionMarketPage,
  actionRangeOf,
  actionSlugOf,
  actionSlugTarget,
  keepActionLinkState,
  readableOldActionHref,
  replaceActionAddress,
  resetActionLinksForTests,
  resolveActionLink,
  setActionLinkScope,
  subscribeActionLinkScope,
  todayActionHref,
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

const GHO_USDC = "/borrow/sepolia/collateral/uniswap-v4-dynamic-stable/gho-usdc"
const GHO_USDC_001 = "/borrow/sepolia/collateral/uniswap-v4-stable/gho-usdc-0.01"
const USDC_WETH_LOOP = "/leverage/sepolia/uniswap-v4-loop-blue-chip/usdc-weth?borrow=gho"
const GHO_V4 = "/borrow/sepolia/borrowable/uniswap-v4-stable/gho"

describe("action addresses", () => {
  it.each([
    ["borrow", "supply", { market: "sepolia-market-3-37" }, `${GHO_USDC}?action=pledge`],
    ["borrow", "pledge", { market: "sepolia-market-3-37" }, `${GHO_USDC}?action=pledge`],
    ["borrow", "borrow", { market: "sepolia-market-3-37" }, `${GHO_USDC}?action=borrow`],
    ["borrow", "repay", { market: "sepolia-market-3-118", debt: "debt:11155111:3:118:0" }, `${GHO_USDC_001}?action=repay&range=custom-0.99-1.01`],
    ["borrow", "remove", { market: "sepolia-market-3-37" }, `${GHO_USDC}?action=remove`],
    ["borrow", "claim", { market: "sepolia-market-3-37" }, `${GHO_USDC}?action=collect`],
    ["borrow", "borrow", { asset: "sepolia-uniswap-v4-stable-ethereum-gho" }, `${GHO_V4}?action=borrow`],
    ["lend", "deposit", { market: "sepolia-ethereum-usdc" }, "/earn/sepolia/usdc?action=deposit"],
    ["lend", "withdraw", { market: "sepolia-ethereum-usdc", amount: "5" }, "/earn/sepolia/usdc?action=withdraw&amount=5"],
    ["loop", "loop", { market: "sepolia-market-3-39--gho" }, `${USDC_WETH_LOOP}&action=open`],
    ["loop", "loop", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63" }, `${USDC_WETH_LOOP}&action=increase`],
    ["loop", "deleverage", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63" }, `${USDC_WETH_LOOP}&action=deleverage`],
    ["loop", "close", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63" }, `${USDC_WETH_LOOP}&action=close`],
    ["lend", "deposit", { market: "usdc" }, "/earn/sandbox/usdc?action=deposit"],
    ["rewards", "claim", { return: "/rewards?tab=quests" }, "/rewards/redeem"],
    ["lend", "deposit", {}, "/earn/deposit"],
    ["borrow", "supply", {}, "/borrow/pledge"],
    ["loop", "loop", {}, "/leverage/open"],
  ] as const)("%s/%s %j opens at %s, and reads back to that action", (product, kind, params, href) => {
    expect(actionPagePath(product, kind, { ...params })).toBe(href)
    expect(actionOfHref(href)).toEqual({ product, kind: kind === "pledge" ? "supply" : kind })
    expect(readActionAddress(href)).toMatchObject({ product })
  })

  it("keeps the ids and the page it came from out of the address, for the page it opens", () => {
    const href = actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" })
    expect(href).toBe(`${USDC_WETH_LOOP}&action=close`)
    expect(actionLinkState(href)).toEqual({ market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" })
    const opened = resolveActionLink(href, "sepolia")
    expect(opened && Object.fromEntries(opened.query)).toEqual({ market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" })
  })

  it("adds position=2 only for a second position on one band", () => {
    const close = (position: string) => actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position })
    expect(close("p-a")).toBe(`${USDC_WETH_LOOP}&action=close`)
    expect(close("p-b")).toBe(`${USDC_WETH_LOOP}&action=close&position=2`)
    expect(close("p-a")).toBe(`${USDC_WETH_LOOP}&action=close`)
    expect(actionLinkState(`${USDC_WETH_LOOP}&action=close&position=2`)?.position).toBe("p-b")
    expect(readActionAddress(`${USDC_WETH_LOOP}&action=close&position=2`)).toMatchObject({ kind: "close", position: 2, market: { kind: "loop", path: USDC_WETH_LOOP } })
    // A link to the pool alone opens the position already linked there.
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", return: "/leverage" })).toBe(`${USDC_WETH_LOOP}&action=close`)
    expect(actionLinkState(`${USDC_WETH_LOOP}&action=close`)).toMatchObject({ position: "p-a", return: "/leverage" })
  })

  it("opens a market page's band when no link names it", () => {
    expect(Object.fromEntries(resolveActionLink("/earn/sepolia/usdc?action=deposit&amount=10", "sepolia")!.query)).toEqual({ market: "sepolia-ethereum-usdc", amount: "10" })
    expect(Object.fromEntries(resolveActionLink("/earn/sandbox/usdc?action=deposit", "sandbox")!.query)).toEqual({ market: "usdc" })
    expect(Object.fromEntries(resolveActionLink(`${GHO_V4}?action=borrow`, "sepolia")!.query)).toEqual({ asset: "sepolia-uniswap-v4-stable-ethereum-gho" })
    expect(Object.fromEntries(resolveActionLink("/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt?borrow=usdt&action=close", "sandbox")!.query)).toEqual({ market: "eth-usdt--usdt" })
    // Another network's page opens on no market: the action page itself is not found there.
    expect(Object.fromEntries(resolveActionLink("/earn/sepolia/usdc?action=deposit", "sandbox")!.query)).toEqual({})
  })

  it("opens again after a reload on the ids the tab kept", () => {
    const href = `${GHO_USDC_001}?action=repay`
    keepActionLinkState(href, { market: "sepolia-market-3-15", debt: "d1" })
    resetActionLinksForTests()
    expect(actionLinkState(href)).toEqual({ market: "sepolia-market-3-15", debt: "d1" })
  })

  it("reads no action from a market page or any other address", () => {
    for (const href of [
      "/earn/sepolia/usdc",
      GHO_USDC_001,
      GHO_V4,
      USDC_WETH_LOOP,
      "/borrow",
      "/rewards",
      "/rewards/x/redeem",
      "/leverage/usdc-weth/close/1",
      "/leverage/usdc-weth/close/x",
      "/earn/usdc/repay",
      "/umbrella/gho/stake",
      "/earn/sepolia/usdc?action=repay",
      "/earn/mainnet/usdc?action=deposit",
      `${GHO_USDC_001}?action=pledge&position=1`,
      `${GHO_USDC_001}?action=pledge&range=Full%20range`,
      "/leverage/sepolia/uniswap-v4-loop-blue-chip/usdc-weth?action=close",
    ])
      expect(readActionAddress(href), href).toBeNull()
  })
})

describe("links to one pool's bands, nameless markets, and other wallets", () => {
  // sepolia-market-3-15, 3-16 and 3-118 are three bands of the v4 GHO / USDC 0.01 pool: Full range, a wide and a
  // narrow Custom range. Its page opens on 3-15.
  it("names a band by its range in words, never a number, and the band the page opens on by none", () => {
    expect(actionRangeOf("pool", "sepolia-market-3-15")).toBe("full")
    expect(actionRangeOf("pool", "sepolia-market-3-16")).toBe("custom-0.34-2.9")
    expect(actionRangeOf("pool", "sepolia-market-3-118")).toBe("custom-0.99-1.01")
    // A pool of one Custom range band names it `custom`.
    expect(actionRangeOf("pool", "sepolia-market-1-6")).toBe("custom")
    expect(actionPagePath("borrow", "supply", { market: "sepolia-market-1-6" })).toBe(
      "/borrow/sepolia/collateral/uniswap-v3-blue-chip/usdc-weth-0.05?action=pledge&range=custom",
    )
    expect(actionRangeOf("pool", "sepolia-market-4-1")).toBeNull()
    for (const { kind, id } of marketAddressEntries()) {
      const range = actionRangeOf(kind, id)
      if (range) expect(range, id).toMatch(/^(full|custom)(-[0-9.]+-[0-9.]+)?$/)
    }
  })

  it("gives each band of a pool its own address, each opening its own band", () => {
    const first = actionPagePath("borrow", "supply", { market: "sepolia-market-3-15" })
    const third = actionPagePath("borrow", "supply", { market: "sepolia-market-3-118" })
    expect(first).toBe(`${GHO_USDC_001}?action=pledge`)
    expect(third).toBe(`${GHO_USDC_001}?action=pledge&range=custom-0.99-1.01`)
    expect(actionLinkState(first)?.market).toBe("sepolia-market-3-15")
    expect(actionLinkState(third)?.market).toBe("sepolia-market-3-118")
    expect(actionPagePath("borrow", "supply", { market: "sepolia-market-3-15" })).toBe(first)
    // Opened in a new tab, the range names its band.
    resetActionLinksForTests()
    expect(resolveActionLink(third, "sepolia")!.query.get("market")).toBe("sepolia-market-3-118")
    expect(resolveActionLink(`${GHO_USDC_001}?action=pledge&range=custom-0.34-2.9`, "sepolia")!.query.get("market")).toBe("sepolia-market-3-16")
    expect(resolveActionLink(`${GHO_USDC_001}?action=pledge&range=full`, "sepolia")!.query.get("market")).toBe("sepolia-market-3-15")
    const page = actionMarketPage("pool", GHO_USDC_001)!
    expect(page.ids).toEqual(["sepolia-market-3-15", "sepolia-market-3-16", "sepolia-market-3-118"])
    expect(actionBandOfRange(page, "custom-0.99-1.01")).toBe("sepolia-market-3-118")
    expect(actionBandOfRange(page, "custom")).toBeNull()
  })

  it("opens a wallet's one position on a band at that band's address, a second one at position=2", () => {
    const remove = (market: string, position?: string) =>
      actionPagePath("borrow", "remove", { market, ...(position ? { position } : {}), return: "/portfolio" })
    const full = `${GHO_USDC_001}?action=remove`
    const narrow = `${GHO_USDC_001}?action=remove&range=custom-0.99-1.01`
    expect(remove("sepolia-market-3-15")).toBe(full)
    expect(remove("sepolia-market-3-15", "nft-1")).toBe(full)
    expect(actionLinkState(full)).toMatchObject({ market: "sepolia-market-3-15", position: "nft-1" })
    expect(remove("sepolia-market-3-118")).toBe(narrow)
    expect(remove("sepolia-market-3-118", "nft-2")).toBe(narrow)
    expect(remove("sepolia-market-3-15", "nft-3")).toBe(`${full}&position=2`)
    expect(remove("sepolia-market-3-118", "nft-4")).toBe(`${narrow}&position=2`)
    expect(actionLinkState(`${full}&position=2`)?.position).toBe("nft-3")
    expect(actionLinkState(narrow)?.position).toBe("nft-2")
  })

  it("never opens a position, or a band the pool does not list, from an address this tab did not link", () => {
    expect(Object.fromEntries(resolveActionLink(`${USDC_WETH_LOOP}&action=close&position=2`, "sepolia")!.query)).toEqual({})
    expect(Object.fromEntries(resolveActionLink(`${GHO_USDC_001}?action=pledge&range=custom-0.5-2`, "sepolia")!.query)).toEqual({})
  })

  it("keeps a market the book cannot name in the query, on the action's short address", () => {
    const one = actionPagePath("borrow", "supply", { market: "sepolia-market-9-1" })
    const two = actionPagePath("borrow", "supply", { market: "sepolia-market-9-2" })
    expect(one).toBe("/borrow/pledge?market=sepolia-market-9-1")
    expect(two).toBe("/borrow/pledge?market=sepolia-market-9-2")
    expect(readActionAddress(two)).toMatchObject({ product: "borrow", kind: "supply", market: null, slug: null })
    resetActionLinksForTests()
    expect(resolveActionLink(two, "sepolia")!.query.get("market")).toBe("sepolia-market-9-2")
  })

  it("reads a link kept for another wallet or network as no link, and forgets the positions on a wallet switch", () => {
    const close = `${USDC_WETH_LOOP}&action=close`
    setActionLinkScope("ethereum-sepolia:0xaa")
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-a" })).toBe(close)
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-b" })).toBe(`${close}&position=2`)
    keepActionLinkState(`${close}&position=2`, { market: "sepolia-market-3-39--gho", position: "p-b" })
    setActionLinkScope("ethereum-sepolia:0xbb")
    expect(actionLinkState(`${close}&position=2`)).toBeNull()
    expect(actionPagePath("loop", "close", { market: "sepolia-market-3-39--gho", position: "p-c" })).toBe(close)
    setActionLinkScope("sandbox:0xaa")
    expect(actionLinkState(`${close}&position=2`)).toBeNull()
    setActionLinkScope("ethereum-sepolia:0xaa")
    expect(actionLinkState(`${close}&position=2`)?.position).toBe("p-b")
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
    window.history.replaceState(null, "", `${GHO_USDC_001}?action=remove`)
    const next = actionPagePath("borrow", "remove", { market: "sepolia-market-3-118", return: "/portfolio" })
    replaceActionAddress(next)
    expect(`${window.location.pathname}${window.location.search}`).toBe(`${GHO_USDC_001}?action=remove&range=custom-0.99-1.01`)
    resetActionLinksForTests()
    expect(actionLinkState(next)).toEqual({ market: "sepolia-market-3-118", return: "/portfolio" })
    expect(openedActionsHere()).toContain(`${GHO_USDC_001}?action=remove&range=custom-0.99-1.01`)
  })
})

describe("older short addresses", () => {
  it("still read as their action, and open today's address on the network the switch is on", () => {
    expect(readActionAddress("/borrow/gho-usdc-0.01/pledge/3")).toMatchObject({ kind: "supply", slug: "gho-usdc-0.01", ordinal: 3, market: null })
    expect(todayActionHref("/borrow/gho-usdc/pledge", "sepolia")).toBe(`${GHO_USDC}?action=pledge`)
    expect(todayActionHref("/borrow/gho-usdc-0.01/pledge/2", "sepolia")).toBe(`${GHO_USDC_001}?action=pledge&range=custom-0.34-2.9`)
    expect(todayActionHref("/borrow/gho-usdc-0.01/pledge/3", "sepolia")).toBe(`${GHO_USDC_001}?action=pledge&range=custom-0.99-1.01`)
    expect(todayActionHref("/earn/usdc/deposit?amount=10", "sepolia")).toBe("/earn/sepolia/usdc?action=deposit&amount=10")
    expect(todayActionHref("/earn/usdc/deposit", "sandbox")).toBe("/earn/sandbox/usdc?action=deposit")
    expect(todayActionHref("/borrow/gho-v4-stable/borrow", "sepolia")).toBe(`${GHO_V4}?action=borrow`)
    expect(todayActionHref("/borrow/no-such-pool/pledge", "sepolia")).toBeNull()
    expect(todayActionHref("/borrow/pledge", "sepolia")).toBeNull()
  })

  it("open a position this tab linked to with its ids, and one it did not as a question of which", () => {
    keepActionLinkState("/leverage/usdc-weth/close/2", { market: "sepolia-market-3-39--gho", position: "p-b" })
    expect(todayActionHref("/leverage/usdc-weth/close/2", "sepolia")).toBe(`${USDC_WETH_LOOP}&action=close`)
    expect(actionLinkState(`${USDC_WETH_LOOP}&action=close`)?.position).toBe("p-b")
    resetActionLinksForTests()
    window.sessionStorage.clear()
    // An ordinal past the pool's bands named a position: without its link the page asks which.
    expect(todayActionHref("/borrow/gho-usdc-0.01/remove/4", "sepolia")).toBe(`${GHO_USDC_001}?action=remove&position=2`)
    expect(Object.fromEntries(resolveActionLink(`${GHO_USDC_001}?action=remove&position=2`, "sepolia")!.query)).toEqual({})
  })
})

describe("old action links", () => {
  it.each([
    [
      "deleverage",
      "?market=sepolia-market-3-39--gho&position=loop%3A11155111%3A40%3A0xaa63&return=%2Fportfolio%3Ftab%3Dloop",
      `${USDC_WETH_LOOP}&action=deleverage`,
      { market: "sepolia-market-3-39--gho", position: "loop:11155111:40:0xaa63", return: "/portfolio?tab=loop" },
    ],
    [
      "repay",
      "?market=sepolia-market-3-118&debt=debt%3A11155111%3A3%3A118%3A0&return=%2Fportfolio",
      `${GHO_USDC_001}?action=repay&range=custom-0.99-1.01`,
      { market: "sepolia-market-3-118", debt: "debt:11155111:3:118:0", return: "/portfolio" },
    ],
    ["deposit", "?market=sepolia-ethereum-usdc&amount=100", "/earn/sepolia/usdc?action=deposit&amount=100", { market: "sepolia-ethereum-usdc" }],
    ["deposit", "?asset=usdc&amount=100", "/earn/sandbox/usdc?action=deposit&amount=100", { asset: "usdc" }],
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
    const words = { borrow: ACTION_WORDS.borrow, earn: ACTION_WORDS.lend, leverage: ACTION_WORDS.loop }
    for (const [page, table] of Object.entries(words)) expect(config).toContain(`${page}: "${Object.keys(table).join("|")}"`)
    expect(config).toContain(`"/rewards/:word(${Object.keys(ACTION_WORDS.rewards).join("|")})"`)
  })

  it("serve an action at each market page's address only with ?action=, so the page itself stays the market's", () => {
    const config = readFileSync(resolve(__dirname, "../../../../next.config.mjs"), "utf8")
    const block = config.slice(config.indexOf("const ACTION_MARKET_PAGES"), config.indexOf("const nextConfig"))
    const sources = [...block.matchAll(/^\s+"(\/[^"]+)": "/gm)].map(([, source]) => source!)
    expect(sources).toEqual([
      "/earn/:network(sandbox|sepolia)/:token",
      "/borrow/:network(sandbox|sepolia)/collateral/:spoke/:pair",
      "/borrow/:network(sandbox|sepolia)/borrowable/:spoke/:token",
      "/leverage/:network(sandbox|sepolia)/:spoke/:pair",
    ])
    expect(config).toContain('has: [{ type: "query", key: "action", value: `(?<word>${ACTION_ROUTE_WORDS[page.split("&")[0]]})` }]')
    expect(config).toContain('destination: `/actions/:word?__page=${page}`')
    expect(config).toContain('{ source: "/", has: [{ type: "query", key: "action", value: "swap" }], destination: "/actions/swap" }')
  })
})
