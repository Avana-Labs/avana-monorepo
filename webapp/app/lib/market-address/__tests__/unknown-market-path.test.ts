import { afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { isUnknownMarketPath, leveragePairPage, sepoliaAddressToLookUp } from "../unknown-market-path"
import { SANDBOX_MARKET_ADDRESSES } from "../sandbox-addresses"
import { SEPOLIA_MARKET_ADDRESSES } from "../sepolia-addresses"
import { proxy } from "@/proxy"

describe("isUnknownMarketPath", () => {
  it("names an address with no market: another network, or a Sandbox market the Sandbox does not list", () => {
    expect(isUnknownMarketPath("/earn/sandbox/zzz")).toBe(true)
    expect(isUnknownMarketPath("/earn/zzz/zzz")).toBe(true)
    expect(isUnknownMarketPath("/leverage/sandbox/zzz/zzz", "?borrow=usdt")).toBe(true)
    expect(isUnknownMarketPath("/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt")).toBe(true)
    expect(isUnknownMarketPath("/borrow/sandbox/collateral/zzz/zzz")).toBe(true)
    expect(isUnknownMarketPath("/borrow/sandbox/borrowable/zzz/zzz")).toBe(true)
  })

  it("leaves every listed market, the action addresses and Sepolia's to their pages", () => {
    for (const entry of SANDBOX_MARKET_ADDRESSES) {
      const [pathname, query] = entry.path.split("?")
      expect(isUnknownMarketPath(pathname!, query ? `?${query}` : "")).toBe(false)
    }
    expect(isUnknownMarketPath("/earn/sandbox/USDC")).toBe(false)
    expect(isUnknownMarketPath("/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt", "?borrow=USDT")).toBe(false)
    expect(isUnknownMarketPath("/earn/gho/deposit")).toBe(false)
    expect(isUnknownMarketPath("/leverage/eth-usdt/open/2")).toBe(false)
    expect(isUnknownMarketPath("/borrow/gho-usdc/pledge")).toBe(false)
    expect(isUnknownMarketPath("/earn/sepolia/zzz")).toBe(false)
    expect(isUnknownMarketPath("/earn")).toBe(false)
    expect(isUnknownMarketPath("/actions/deposit")).toBe(false)
    expect(isUnknownMarketPath("/borrow/collateral/uni-v2-weth-usdc")).toBe(false)
  })

  it("serves an unknown market's address from the 404 page", async () => {
    const unknown = await proxy(new NextRequest("https://app.example/earn/sandbox/zzz"))
    expect(unknown.headers.get("x-middleware-rewrite")).toBe("https://app.example/404")
    const known = await proxy(new NextRequest("https://app.example/earn/sandbox/usdc"))
    expect(known.headers.get("x-middleware-rewrite")).toBeNull()
    expect(known.headers.get("content-security-policy")).toBeTruthy()
  })

  it("serves a shared chat's address with no possible token from the 404 page", async () => {
    const malformed = await proxy(new NextRequest("https://app.example/share/gho"))
    expect(malformed.headers.get("x-middleware-rewrite")).toBe("https://app.example/404")
    const wellFormed = await proxy(new NextRequest(`https://app.example/share/${"a".repeat(48)}`))
    expect(wellFormed.headers.get("x-middleware-rewrite")).toBeNull()
  })


  it("asks the chain's lists about a Sepolia address the app does not ship with, and only those", () => {
    for (const entry of SEPOLIA_MARKET_ADDRESSES) {
      const [pathname, query] = entry.path.split("?")
      expect(sepoliaAddressToLookUp(pathname!, query ? `?${query}` : "")).toBeNull()
    }
    expect(sepoliaAddressToLookUp("/borrow/sepolia/collateral/x/y")).toEqual({ kind: "pool", path: "/borrow/sepolia/collateral/x/y" })
    expect(sepoliaAddressToLookUp("/borrow/sepolia/borrowable/X/Y")).toEqual({ kind: "asset", path: "/borrow/sepolia/borrowable/x/y" })
    expect(sepoliaAddressToLookUp("/earn/sepolia/zzz")).toEqual({ kind: "earn", path: "/earn/sepolia/zzz" })
    expect(sepoliaAddressToLookUp("/leverage/sepolia/a/b", "?borrow=GHO")).toEqual({ kind: "loop", path: "/leverage/sepolia/a/b?borrow=gho" })
    expect(sepoliaAddressToLookUp("/earn/sandbox/zzz")).toBeNull()
    expect(sepoliaAddressToLookUp("/earn/gho/deposit")).toBeNull()
    expect(sepoliaAddressToLookUp("/earn")).toBeNull()
    expect(isUnknownMarketPath("/leverage/sepolia/a/b")).toBe(true)
  })

  describe("a Sepolia address the app does not ship with", () => {
    afterEach(() => vi.unstubAllGlobals())
    const answer = (response: Response | Error) =>
      vi.stubGlobal("fetch", vi.fn(async () => (response instanceof Error ? Promise.reject(response) : response)))

    it("gets the 404 page when the chain lists no market there", async () => {
      answer(Response.json({ known: false }))
      const response = await proxy(new NextRequest("https://app.example/borrow/sepolia/collateral/x/y"))
      expect(response.headers.get("x-middleware-rewrite")).toBe("https://app.example/404")
      const asked = new URL(String(vi.mocked(fetch).mock.calls[0]![0]))
      expect(asked.pathname).toBe("/api/market-address")
      expect(asked.searchParams.get("kind")).toBe("pool")
      expect(asked.searchParams.get("path")).toBe("/borrow/sepolia/collateral/x/y")
    })

    it("is left to its page when the chain lists it, or cannot answer", async () => {
      for (const reply of [Response.json({ known: true }), new Response(null, { status: 503 }), new Error("offline")]) {
        answer(reply)
        const response = await proxy(new NextRequest("https://app.example/earn/sepolia/new-token"))
        expect(response.headers.get("x-middleware-rewrite")).toBeNull()
      }
    })

    it("is never asked about for an address the app ships with", async () => {
      answer(Response.json({ known: false }))
      await proxy(new NextRequest(`https://app.example${SEPOLIA_MARKET_ADDRESSES[0]!.path}`))
      expect(fetch).not.toHaveBeenCalled()
    })
  })
})

describe("leveragePairPage", () => {
  it("opens a Leverage pair's page from its address without a debt, or with a debt it is not lent in", () => {
    expect(leveragePairPage("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc")).toBe("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc?borrow=gho")
    expect(leveragePairPage("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc", "?borrow=usdc")).toBe(
      "/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc?borrow=gho",
    )
    expect(leveragePairPage("/leverage/sandbox/uniswap-v4-loop-stable/usdc-usdt")).toBe("/leverage/sandbox/uniswap-v4-loop-stable/usdc-usdt?borrow=usdt")
  })

  it("leaves a listed address, an action address and an unknown pair alone", () => {
    expect(leveragePairPage("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc", "?borrow=GHO")).toBeNull()
    expect(leveragePairPage("/leverage/sepolia/uniswap-v4-loop-stable/zzz-usdc")).toBeNull()
    expect(leveragePairPage("/leverage/eth-usdt/open/2")).toBeNull()
    expect(leveragePairPage("/leverage")).toBeNull()
  })

  it("is answered by the proxy with a redirect", async () => {
    const response = await proxy(new NextRequest("https://app.example/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc"))
    expect(response.status).toBe(307)
    expect(response.headers.get("location")).toBe("https://app.example/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc?borrow=gho")
  })
})
