import { describe, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { isUnknownMarketPath } from "../unknown-market-path"
import { SANDBOX_MARKET_ADDRESSES } from "../sandbox-addresses"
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

  it("serves an unknown market's address from the 404 page", () => {
    const unknown = proxy(new NextRequest("https://app.example/earn/sandbox/zzz"))
    expect(unknown.headers.get("x-middleware-rewrite")).toBe("https://app.example/404")
    const known = proxy(new NextRequest("https://app.example/earn/sandbox/usdc"))
    expect(known.headers.get("x-middleware-rewrite")).toBeNull()
    expect(known.headers.get("content-security-policy")).toBeTruthy()
  })
})
