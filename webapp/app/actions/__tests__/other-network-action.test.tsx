import { isValidElement } from "react"
import { describe, expect, it, vi } from "vitest"

vi.mock("next/server", () => ({ connection: async () => undefined }))
vi.mock("next/headers", () => ({ headers: async () => ({ get: (key: string) => (key === "sec-fetch-site" ? "same-origin" : null) }) }))
vi.mock("@/app/lib/i18n/server-title", () => ({
  localizedTitle: async (title: string) => title,
  missingMarketTitle: async (market: { otherNetwork?: string | null }) =>
    market.otherNetwork === "sandbox" ? "This is a Sandbox asset." : "Page not found",
}))
vi.mock("@/app/lib/network-mode/server", () => ({ readNetworkMode: async () => "ethereum-sepolia" }))
vi.mock("@/app/lib/market-address/server", () => ({ readChainAddressesNow: async () => undefined }))
vi.mock("@/app/lib/market-address/route-segments", () => ({
  marketOfRoute: async (_kind: string, network: string, parts: string[]) => ({
    found: false,
    otherNetwork: network === "sandbox" ? "sandbox" : null,
    path: `/earn/${network}/${parts.join("/")}`,
  }),
}))
vi.mock("@/app/lib/lend-detail/sepolia-twin", () => ({
  sepoliaEarnTwin: async (token: string) => (token === "usdc" ? { href: "/earn/sepolia/usdc", symbol: "USDC" } : undefined),
}))

import ActionPage, { generateMetadata } from "../[action]/page"
import { NotFoundContent } from "@/app/not-found-content"

const depositOn = (network: string, token: string) => ({
  params: Promise.resolve({ action: "deposit" }),
  searchParams: Promise.resolve({ __page: "earn", __kind: "earn", __network: network, __a: token, action: "deposit" }),
})

// Back after a switch to Sepolia lands on a Sandbox deposit's address: it shows what the market's own page shows.
describe("an action on the other network's market", () => {
  it("names the network it is on and offers the Sepolia market of the same token", async () => {
    const page = await ActionPage(depositOn("sandbox", "usdc"))
    expect(isValidElement(page) && page.type).toBe(NotFoundContent)
    expect((page as { props: object }).props).toEqual({
      otherNetwork: "sandbox",
      product: "earn",
      twin: { href: "/earn/sepolia/usdc", symbol: "USDC" },
    })
  })

  it("names the network without a twin for a Sandbox-only token", async () => {
    const page = await ActionPage(depositOn("sandbox", "meta"))
    expect((page as { props: object }).props).toEqual({ otherNetwork: "sandbox", product: "earn" })
  })

  it("titles the tab as the market page does", async () => {
    const metadata = await generateMetadata(depositOn("sandbox", "usdc"))
    expect(metadata.title).toBe("This is a Sandbox asset.")
  })
})
