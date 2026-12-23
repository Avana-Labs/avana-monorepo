import { describe, expect, it } from "vitest"
import nextConfig from "../../next.config.mjs"
import { iconPassThroughLoader, LOCAL_ICON_VERSION } from "@/app/lib/local-asset-icons"

describe("token icon caching", () => {
  it("serves local icons immutable for a year", async () => {
    const rules = await nextConfig.headers!()
    for (const source of ["/asset-icons/:path*", "/stock-Icons/:path*"]) {
      const rule = rules.find((r) => r.source === source)
      expect(rule?.headers).toContainEqual({ key: "Cache-Control", value: "public, max-age=31536000, immutable" })
    }
  })

  it("keeps the web manifest and favicon a day in the browser", async () => {
    const rules = await nextConfig.headers!()
    for (const source of ["/manifest.webmanifest", "/favicon.svg"]) {
      const rule = rules.find((r) => r.source === source)
      expect(rule?.headers).toContainEqual({ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" })
    }
  })

  it("reuses a visited page for five minutes on a client navigation", () => {
    expect(nextConfig.experimental?.staleTimes?.dynamic).toBe(300)
  })

  it("keys icons by version, never by deployment", () => {
    process.env.NEXT_DEPLOYMENT_ID = "dpl_test"
    expect(iconPassThroughLoader({ src: "/asset-icons/w64/eth.webp" })).toBe(`/asset-icons/w64/eth.webp?v=${LOCAL_ICON_VERSION}`)
    expect(iconPassThroughLoader({ src: "https://x.test/a.png" })).toBe("https://x.test/a.png")
  })
})
