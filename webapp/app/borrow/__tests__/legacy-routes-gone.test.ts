import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { fetchSandboxLoopMarketDetail } from "@/app/lib/sandbox-mode/loop-detail-server"
import { MULTIPLY_MARKET_ROWS } from "@sandbox/app/lib/multiply-sim"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { buildMultiplyTrendingSnapshots, catalogMarketToRow } from "@sandbox/app/lib/multiply-system/read-model"
import { REWARD_TASK_DEEP_LINKS } from "@sandbox/app/lib/rewards-engine/catalog"
import { marketIdAt } from "@/app/lib/market-address/book"

/**
 * The old routes are gone: /multiply and /loop (Leverage lives at /leverage), /borrow/asset (asset pages are /borrow/assets/<id>) and
 * /borrow/pool (market pages are /borrow/collateral/<id>). No route folder stays, and no code links to one.
 * /lend/markets, /borrow/markets and /transactions moved to /earn/assets, /borrow/collateral and /activity, and /swap to
 * /actions/swap.
 * next.config.mjs keeps only the redirects a browser still needs; links saved with an old address are read at today's
 * (app/lib/stored-links.ts).
 */

const THIS_FILE = fileURLToPath(import.meta.url)
const WEBAPP = path.resolve(path.dirname(THIS_FILE), "../../..")

const GONE_ROUTES = ["app/multiply", "app/borrow/asset", "app/borrow/pool", "app/lend", "app/hub", "app/transactions", "app/borrow/markets", "app/swap", "app/earn/assets", "app/borrow/assets", "app/borrow/collateral", "app/loop"]

/** A quoted or templated path into an old Borrow route: "/borrow/pool/…", `/borrow/asset/${id}`. */
const OLD_BORROW_LINK = /["'`(]\/borrow\/(?:pool|asset)(?:[/?#"'`)])/
/** A quoted or templated path into a market page's older form: "/earn/assets/…", `/loop/markets/${id}`. */
const OLD_MARKET_LINK = /["'`(]\/(?:earn\/assets|borrow\/assets|borrow\/collateral|loop\/markets)\//
const MARKET_LINK_READERS = /(?:^|[\\/])(?:stored-links|book)(?:\.test)?\.tsx?:/

/** A quoted or templated path to /multiply. */
const OLD_MULTIPLY_LINK = /["'`(]\/multiply(?:[/?#"'`)])/

/** A quoted or templated path to the Leverage page's old address, "/loop" or `/loop/${network}/…`. */
const OLD_LOOP_LINK = /["'`(]\/loop(?:[/?#"'`)])/
/** Code that reads an old saved address at today's. */
const OLD_LINK_READERS = /(?:^|[\\/])(?:stored-links|book|chain-addresses|ask-ai-markdown)\.tsx?:/

/** A quoted or templated path to a page that moved: Earn's old names, the old receipts and the old Swap page. */
const OLD_MOVED_LINK = /["'`(]\/(?:lend|hub|swap|transactions|audits|portfolio-2|trade)(?:[/?#"'`)])/

function codeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) codeFiles(full, out)
    else if (/\.(ts|tsx|mts|mjs|js)$/.test(entry) && full !== THIS_FILE) out.push(full)
  }
  return out
}

function linksIn(root: string, pattern: RegExp): string[] {
  const dir = path.join(WEBAPP, root)
  if (!existsSync(dir)) return []
  return codeFiles(dir).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, index) => (pattern.test(line) ? [`${path.relative(WEBAPP, file)}:${index + 1}`] : [])),
  )
}

describe("old routes", () => {
  it("have no route folder left", () => {
    for (const route of GONE_ROUTES) expect(existsSync(path.join(WEBAPP, route)), route).toBe(false)
  })

  // Nothing redirects or serves an old address: /borrow/markets, /dashboard and /lend are "Page not found".
  it("have no redirect or rewrite", () => {
    const config = readFileSync(path.join(WEBAPP, "next.config.mjs"), "utf8")
    expect(config).not.toContain("async redirects()")
    expect(config).not.toContain("/borrow/markets")
    expect(config).not.toContain('source: "/dashboard"')
  })

  it("are linked from no code in the app or its tests", () => {
    expect(linksIn("app", OLD_BORROW_LINK)).toEqual([])
    expect(linksIn("tests", OLD_BORROW_LINK)).toEqual([])
    expect(linksIn("app", OLD_MULTIPLY_LINK)).toEqual([])
    expect(linksIn("tests", OLD_MULTIPLY_LINK)).toEqual([])
    const storedLinkFiles = /(?:^|[\\/])stored-links(?:\.test)?\.tsx?:/
    expect(linksIn("app", OLD_MOVED_LINK).filter((at) => !storedLinkFiles.test(at))).toEqual([])
    expect(linksIn("tests/e2e", OLD_MOVED_LINK)).toEqual([])
  })

  it("link the Leverage page only at /leverage, never at its old /loop", () => {
    for (const root of ["app", "sandbox", "components", "lib", "config", "scripts", "tests/e2e"]) {
      expect(linksIn(root, OLD_LOOP_LINK).filter((at) => !OLD_LINK_READERS.test(at) && !/__tests__/.test(at)), root).toEqual([])
    }
    const config = readFileSync(path.join(WEBAPP, "next.config.mjs"), "utf8")
    expect(config).not.toMatch(/["'`]\/loop[/"'`]/)
  })

  it("leave no market link in an older form", () => {
    for (const root of ["app", "sandbox", "components", "tests/e2e"]) {
      expect(linksIn(root, OLD_MARKET_LINK).filter((at) => !MARKET_LINK_READERS.test(at) && !/__tests__/.test(at))).toEqual([])
    }
  })

  it("are linked from no Sandbox code", () => {
    expect(linksIn("sandbox", OLD_BORROW_LINK)).toEqual([])
    expect(linksIn("sandbox", OLD_MULTIPLY_LINK)).toEqual([])
    expect(linksIn("sandbox", OLD_MOVED_LINK)).toEqual([])
  })

  it("leave every Sandbox Leverage link on a real Leverage page", async () => {
    const links = [
      ...MULTIPLY_MARKET_ROWS.map((row) => row.href),
      ...MULTIPLY_MARKET_CATALOG.map((market) => catalogMarketToRow(market).href),
      ...buildMultiplyTrendingSnapshots([...MULTIPLY_MARKET_CATALOG]).map((snapshot) => snapshot.href),
      REWARD_TASK_DEEP_LINKS["first-multiply"]!,
      REWARD_TASK_DEEP_LINKS["first-deleverage"]!,
    ]
    expect(links.length).toBeGreaterThan(MULTIPLY_MARKET_CATALOG.length)
    for (const href of new Set(links)) {
      if (href === "/leverage") continue
      expect(href, href).toMatch(/^\/leverage\/sandbox\/[^/]+\/[^/]+\?borrow=[a-z0-9]+$/)
      const id = marketIdAt("loop", href)
      const detail = id ? await fetchSandboxLoopMarketDetail(id) : null
      expect(detail?.id, href).toBe(id)
    }
  }, 60_000)
})
