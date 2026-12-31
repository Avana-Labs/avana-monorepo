import { describe, expect, it, vi } from "vitest"

const request = vi.hoisted(() => ({ headers: new Map<string, string>(), mode: "sepolia" as string }))
vi.mock("next/server", () => ({ connection: async () => undefined }))
vi.mock("next/headers", () => ({ headers: async () => ({ get: (key: string) => request.headers.get(key) ?? null }) }))
vi.mock("@/app/lib/i18n/server-title", () => ({ localizedTitle: async (title: string) => title }))
vi.mock("@/app/lib/network-mode/server", () => ({ readNetworkMode: async () => request.mode }))
vi.mock("@/app/lib/market-address/server", () => ({ readChainAddressesNow: async () => undefined }))

import { generateMetadata } from "../[action]/page"

const metadataOf = (headers: Record<string, string>) => {
  request.headers = new Map(Object.entries(headers))
  return generateMetadata({ params: Promise.resolve({ action: "deposit" }), searchParams: Promise.resolve({ __page: "earn", __slug: "gho" }) })
}

describe("an action page's tab title", () => {
  it("names the action on a reload, while the page checks the link, never Page not found", async () => {
    const metadata = await metadataOf({ "sec-fetch-site": "none" })
    expect(metadata.title).toBe("Deposit")
    expect(metadata.robots).toEqual({ index: false })
  })

  it("names the action when opened inside the app", async () => {
    const metadata = await metadataOf({ "sec-fetch-site": "same-origin" })
    expect(JSON.stringify(metadata.title)).toContain("Deposit")
  })

  it("names the not-found page when the pool is not on this network", async () => {
    request.headers = new Map([["sec-fetch-site", "same-origin"]])
    request.mode = "sandbox"
    const metadata = await generateMetadata({
      params: Promise.resolve({ action: "open" }),
      searchParams: Promise.resolve({ __page: "leverage", __slug: "no-such-pool" }),
    })
    request.mode = "sepolia"
    expect(metadata.title).toBe("Page not found")
  })
})
