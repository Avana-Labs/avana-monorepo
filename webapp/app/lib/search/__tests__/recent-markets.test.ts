import { describe, expect, it } from "vitest"
import { SANDBOX_MARKET_ADDRESSES } from "@/app/lib/market-address/sandbox-addresses"
import { installMarketAddresses } from "@/app/lib/market-address/book"
import { chainMarketAddresses } from "@/app/lib/market-address/chain-addresses"
import { recentIdAt } from "../recent-markets"

const PREFIX = { earn: "lend", asset: "borrow", pool: "pool", loop: "loop" } as const

function split(path: string): [string, string] {
  const at = path.indexOf("?")
  return at < 0 ? [path, ""] : [path.slice(0, at), path.slice(at)]
}

describe("a market page joins search's Recent list under its result id", () => {
  it("for every Sandbox market page", () => {
    expect(SANDBOX_MARKET_ADDRESSES).toHaveLength(207)
    for (const entry of SANDBOX_MARKET_ADDRESSES) {
      const [pathname, search] = split(entry.path)
      expect(recentIdAt(pathname, search), entry.path).toBe(`${PREFIX[entry.kind]}-${entry.id}`)
    }
  })

  it("for a Sepolia market page, a Loop page with its other query too", () => {
    const SEPOLIA = 11155111
    installMarketAddresses(
      chainMarketAddresses(
        [
          { scope: "lend", slug: "sepolia-ethereum-usdc", chainId: SEPOLIA, symbol: "USDC" },
          { scope: "pool", slug: "sepolia-market-7-1", chainId: SEPOLIA, symbol: "GHO / USDC", spokeId: "0x71", spokeName: "Uniswap v4 Loop Stable" },
        ],
        [{ id: "sepolia-market-7-1--usdc", chainId: SEPOLIA, poolSlug: "sepolia-market-7-1", token0: { symbol: "GHO" }, token1: { symbol: "USDC" }, debt: { symbol: "USDC" } }],
      ),
    )
    expect(recentIdAt("/earn/sepolia/usdc", "")).toBe("lend-sepolia-ethereum-usdc")
    expect(recentIdAt("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc", "?tab=risk&borrow=usdc")).toBe("loop-sepolia-market-7-1--usdc")
  })

  it("for no other page", () => {
    for (const path of ["/", "/earn", "/borrow", "/leverage", "/portfolio", "/earn/sandbox/not-a-token", "/actions/loop"]) {
      expect(recentIdAt(path, "")).toBeNull()
    }
  })
})
