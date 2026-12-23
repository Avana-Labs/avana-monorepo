import fs from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"

const opened = vi.hoisted(() => ({ files: [] as string[] }))
vi.mock("@sandbox/app/lib/sandbox-data/snapshot/index", () => ({
  MARKET_SNAPSHOT_LOADERS: new Proxy({}, { get: (_, key: string) => (opened.files.push(key), undefined) }),
}))
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { SANDBOX_TRANSLATIONS } from "../translations"

const LEND = path.resolve("sandbox/app/lib/sandbox-data/snapshot/lend")
const slugs = fs.readdirSync(LEND).map((file) => file.replace(/\.json$/, "").replaceAll("__", ":"))

describe("Sandbox Earn sparklines", () => {
  it("come from one small file: no market's detail file (150 KB each) is loaded for them", async () => {
    const context = { hasEngine: false, read: resolveSnapshotQuery }
    const rows = (await SANDBOX_TRANSLATIONS["markets:getLendSparklines"]!({ slugs }, context)) as { slug: string; points: number[]; timestamps: number[] }[]
    expect(opened.files).toEqual([])
    expect(rows.map((row) => row.slug)).toEqual(slugs)
    // Each line ends on the supply APY its Earn row lists (its Hub's Aave curve): the history times the factor that puts
    // its last served day on that figure.
    const listed = new Map(
      ((await resolveSnapshotQuery("markets:listLendMarketSnapshots", {})) as { slug: string; supplyApyPct: number }[]).map(
        (entry) => [entry.slug, entry.supplyApyPct],
      ),
    )
    for (const row of rows) {
      const market = JSON.parse(fs.readFileSync(`${LEND}/${row.slug.replaceAll(":", "__")}.json`, "utf8"))
      const history = (market.hero.apy.points as { t: string; v: number }[]).filter((point) => point.t <= "2026-09-22")
      const last = history.at(-1)?.v ?? 0
      const now = listed.get(row.slug)
      const ratio = last > 0 && now != null ? now / last : 1
      expect(row.points, row.slug).toEqual(history.slice(-24).map((point) => Math.round(point.v * ratio * 100) / 100))
      expect(row.points.at(-1), row.slug).toBeCloseTo(now ?? 0, 2)
      expect(row.timestamps).toHaveLength(24)
    }
    // The last real day is drawn as today.
    expect(new Date(rows[0]!.timestamps.at(-1)!).toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10))
  })
})
