import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { fetchSandboxLoopMarketDetail } from "@/app/lib/sandbox-mode/loop-detail-server"
import { resolveActionCloseHref } from "@sandbox/app/lib/action-system/contracts"
import { MULTIPLY_MARKET_ROWS } from "@sandbox/app/lib/multiply-sim"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { buildMultiplyTrendingSnapshots, catalogMarketToRow } from "@sandbox/app/lib/multiply-system/read-model"
import { REWARD_TASK_DEEP_LINKS } from "@sandbox/app/lib/rewards-engine/catalog"

/**
 * The old routes are gone: /multiply (Loop lives at /loop), /borrow/asset (asset pages are /borrow/assets/<id>) and
 * /borrow/pool (market pages are /borrow/collateral/<id>). No route folder stays.
 * /lend/markets, /borrow/markets and /transactions moved to /earn/assets, /borrow/collateral and /activity.
 * next.config.mjs keeps only the redirects a browser still needs; links saved with an old address are read at today's
 * (app/lib/stored-links.ts).
 */

const THIS_FILE = fileURLToPath(import.meta.url)
const WEBAPP = path.resolve(path.dirname(THIS_FILE), "../../..")

const GONE_ROUTES = ["app/multiply", "app/borrow/asset", "app/borrow/pool", "app/lend", "app/hub", "app/transactions", "app/borrow/markets"]

describe("old routes", () => {
  it("have no route folder left", () => {
    for (const route of GONE_ROUTES) expect(existsSync(path.join(WEBAPP, route)), route).toBe(false)
  })

  // Browsers keep a permanent redirect for good: /borrow/markets/<band> once sent them to /borrow/markets/<pair's band>,
  // and /portfolio to /dashboard, so those two addresses stay open. Nothing else redirects: /lend is "Page not found".
  it("keep only the redirects a browser still needs", () => {
    const config = readFileSync(path.join(WEBAPP, "next.config.mjs"), "utf8")
    const redirects = config.slice(config.indexOf("async redirects()"), config.indexOf("async rewrites()"))
    expect([...redirects.matchAll(/source: "([^"]+)", destination: "([^"]+)"/g)].map(([, from, to]) => [from, to])).toEqual([
      ["/borrow/markets/:path*", "/borrow/collateral/:path*"],
    ])
    expect(config).toContain('{ source: "/dashboard", destination: "/portfolio" }')
  })

  it("leave every Sandbox Loop link on a real Loop page", async () => {
    const links = [
      ...MULTIPLY_MARKET_ROWS.map((row) => row.href),
      ...MULTIPLY_MARKET_CATALOG.map((market) => catalogMarketToRow(market).href),
      ...buildMultiplyTrendingSnapshots([...MULTIPLY_MARKET_CATALOG]).map((snapshot) => snapshot.href),
      REWARD_TASK_DEEP_LINKS["first-multiply"]!,
      REWARD_TASK_DEEP_LINKS["first-deleverage"]!,
      resolveActionCloseHref("multiply"),
    ]
    expect(links.length).toBeGreaterThan(MULTIPLY_MARKET_CATALOG.length)
    for (const href of new Set(links)) {
      if (href === "/loop") continue
      expect(href, href).toMatch(/^\/loop\/markets\/[^/]+$/)
      // The Loop detail route's own Sandbox lookup (app/loop/markets/[marketId] in Sandbox) finds the market.
      const detail = await fetchSandboxLoopMarketDetail(href.slice("/loop/markets/".length))
      expect(detail?.id, href).toBe(href.slice("/loop/markets/".length))
    }
  }, 60_000)
})
