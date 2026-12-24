import { describe, expect, it } from "vitest"
import nextConfig from "../../next.config.mjs"
import { LOCAL_ICON_VERSION, localIconSrc } from "@/app/lib/local-asset-icons"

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

  it("keeps Avana's own logos and drawings in the browser, refreshed behind the page", async () => {
    const rules = await nextConfig.headers!()
    for (const source of ["/avana-:name.png", "/asset-rewards/:path*", "/illustrations/:path*"]) {
      const rule = rules.find((r) => r.source === source)
      expect(rule?.headers).toContainEqual({ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=31536000" })
    }
  })

  // One token was up to four files: a size per slot, with the version on some only (24 Dec).
  it("gives an icon one address, whatever form it is named in", () => {
    const eth = `/asset-icons/w128/eth.webp?v=${LOCAL_ICON_VERSION}`
    for (const src of ["/asset-icons/eth.png", "/asset-icons/w64/eth.webp", eth]) expect(localIconSrc(src)).toBe(eth)
    expect(localIconSrc("https://x.test/a.png")).toBe("https://x.test/a.png")
    expect(localIconSrc("/avana-icon-32.png")).toBe("/avana-icon-32.png")
  })
})
