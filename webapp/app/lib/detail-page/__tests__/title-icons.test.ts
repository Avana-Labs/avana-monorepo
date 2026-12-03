import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  borrowAssetFromSnapshot,
  borrowMarketFromSnapshot,
  type ConvexMarketSnapshot,
} from "@/app/lib/borrow-system/market-hydration"
import { titleIconUrl } from "@/app/lib/detail-page/title-icon"
import { getLocalAssetIcon, sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { visual as loopVisual } from "@/app/lib/loop-system/detail"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"

/**
 * C12: /borrow/assets/uni-v3-stable:dai drew a broken image. The Sandbox snapshots name `/asset-icons/dai.svg`, which
 * the app does not ship, and the Borrow builders trusted it over the app's own dai.png. This walks every detail
 * route's assets (Lend, Borrow asset, Borrow pool, Loop) and fails if a title icon names a file the app does not have.
 */

const WEBAPP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const PUBLIC = path.join(WEBAPP, "public")
const SNAPSHOTS = path.join(WEBAPP, "sandbox/app/lib/sandbox-data/snapshot")

/** The file a title would fail to load, or null: no URL draws the token's letter, a remote URL is not ours to check. */
function brokenIcon(url: string | null | undefined): string | null {
  if (!url || /^https:\/\//i.test(url)) return null
  // The title asks for the sized variant of a local icon (HeroTokenAvatar: 64px).
  for (const file of new Set([url, sizedLocalIconSrc(url, 64)])) {
    if (!existsSync(path.join(PUBLIC, decodeURIComponent(file)))) return file
  }
  return null
}

function snapshots(scope: "asset" | "pool" | "lend" | "multiply"): ConvexMarketSnapshot[] {
  const dir = path.join(SNAPSHOTS, scope)
  return readdirSync(dir).map((file) => {
    const recorded = JSON.parse(readFileSync(path.join(dir, file), "utf8")) as Record<string, unknown>
    const snap = recorded["markets.getMarketSnapshot"] as ConvexMarketSnapshot | undefined
    // Lend snapshots carry no market snapshot of their own: their file name is the market's slug and symbol.
    return snap ?? ({ scope, slug: file.replace(/\.json$/, ""), symbol: file.replace(/\.json$/, "").toUpperCase() } as ConvexMarketSnapshot)
  })
}

const loopLegs = (name: string) => name.split("/").map((leg) => leg.trim()).filter(Boolean)

describe("detail title icons", () => {
  it("resolves a Spoke-scoped asset id to the app's icon for its token, never the snapshot's missing file", () => {
    expect(titleIconUrl("uni-v3-stable:dai", "/asset-icons/dai.svg")).toBe("/asset-icons/dai.png")
    expect(titleIconUrl("DAI", "/asset-icons/dai.svg")).toBe("/asset-icons/dai.png")
    expect(titleIconUrl("NOT-A-TOKEN", "/asset-icons/missing.svg")).toBeNull()
    expect(titleIconUrl("NOT-A-TOKEN", "https://example.org/token.png")).toBe("https://example.org/token.png")
  })

  it("draws a real icon file on every Sandbox Borrow asset page", () => {
    const pages = snapshots("asset")
    expect(pages.length).toBeGreaterThan(0)
    for (const snap of pages) {
      const icon = borrowAssetFromSnapshot(snap, []).display.visual.iconUrl
      expect(brokenIcon(icon), snap.slug).toBeNull()
      expect(icon, `${snap.slug} has no icon`).toBeTruthy()
    }
  })

  it("draws a real icon file for both tokens on every Sandbox Borrow pool page", () => {
    for (const snap of snapshots("pool")) {
      for (const visual of borrowMarketFromSnapshot(snap, []).display.visuals) {
        expect(brokenIcon(visual.iconUrl), `${snap.slug} ${visual.symbol}`).toBeNull()
      }
    }
  })

  it("draws a real icon file on every Sandbox Lend and Loop page", () => {
    for (const snap of snapshots("lend")) {
      const icon = getLocalAssetIcon(snap.symbol ?? snap.slug)
      expect(brokenIcon(icon), snap.slug).toBeNull()
      expect(icon, snap.slug).not.toMatch(/placeholder/)
    }
    for (const snap of snapshots("multiply")) {
      for (const leg of loopLegs(snap.name ?? snap.slug)) {
        const icon = loopVisual(leg).iconUrl
        expect(brokenIcon(icon), `${snap.slug} ${leg}`).toBeNull()
        expect(icon, `${snap.slug} ${leg}`).not.toMatch(/placeholder/)
      }
    }
  })

  it("draws a real icon file for every token a chain lists", () => {
    // The tokens the app trades on a chain and the Hub assets a deployment lists (scripts/local-convex-seed.ts).
    const chainTokens = [...SWAP_ASSETS.filter((asset) => !asset.isLpToken).map((asset) => asset.symbol), "USDC", "USDT", "GHO"]
    for (const symbol of chainTokens) {
      const icon = titleIconUrl(symbol)
      expect(icon, symbol).toBeTruthy()
      expect(brokenIcon(icon), symbol).toBeNull()
    }
  })
})
