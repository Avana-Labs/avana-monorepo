import { afterEach, describe, expect, it, vi } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import { getMultiplyMarketById } from "@sandbox/app/lib/multiply-system/catalog"

/**
 * Ask AI check-ins in the Sandbox (wallet/askCheckins.ts): the Sandbox has no wallet for the backend to keep them
 * under, so the tab keeps them, checks them when prices refresh, and its bell shows the alert.
 */
const WALLET = "0x0000000000000000000000000000000000000a11"
const NOW = Date.UTC(2026, 11, 23, 12)
const OTHER_LOOP = "eth-gho"

function engineWith(tables: Record<string, Record<string, unknown>[]> = {}) {
  const indexes: IndexMap = {}
  for (const [table, definition] of Object.entries(schema.tables)) indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
  const db = new MemoryDatabase(indexes)
  for (const [table, rows] of Object.entries(tables)) for (const row of rows) db.insertRaw(table, row)
  return new SandboxEngine(db, WALLET)
}

const ethQuote = (priceUsd: number, updatedAt: number) => ({
  symbol: "eth",
  llamaId: "coingecko:ethereum",
  priceUsd,
  source: "defillama",
  status: "fresh" as const,
  confidence: 0.99,
  updatedAt,
})

afterEach(() => vi.restoreAllMocks())

describe("Sandbox check-ins", () => {
  it("sets one from an Ask AI answer once, fires at once when crossed, and the bell shows it", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const engine = engineWith({ tokenPrices: [ethQuote(3_400, NOW - 60_000)] })
    const set = { wallet: WALLET, key: "call-1", kind: "price", symbol: "ETH", direction: "above", threshold: 1 }
    expect(await engine.runMutation("wallet/askCheckins:create", set)).toMatchObject({ ok: true, description: "ETH price above $1", created: true })
    // The same answer read again (a reload) sets nothing new.
    expect(await engine.runMutation("wallet/askCheckins:create", set)).toMatchObject({ created: false })
    expect(await engine.runQuery("wallet/askCheckins:mine", { wallet: WALLET })).toEqual([
      expect.objectContaining({ description: "ETH price above $1", paused: false }),
    ])
    const feed = (await engine.runQuery("wallet/notifications:list", { wallet: WALLET })) as Array<{ kind: string; title: string; body: string; read: boolean }>
    expect(feed.filter((row) => row.kind === "ask-checkin")).toEqual([
      expect.objectContaining({ title: "ETH price above $1", body: "Now $3,400.00.", read: false }),
    ])
  })

  it("fires when a price refresh crosses the line, and a paused one does not", async () => {
    let now = NOW
    vi.spyOn(Date, "now").mockImplementation(() => now)
    const engine = engineWith({ tokenPrices: [ethQuote(3_400, NOW - 60_000)] })
    await engine.runMutation("wallet/askCheckins:create", { wallet: WALLET, key: "a", kind: "price", symbol: "eth", direction: "below", threshold: 3_000 })
    await engine.runMutation("wallet/askCheckins:create", { wallet: WALLET, key: "b", kind: "price", symbol: "eth", direction: "below", threshold: 3_100 })
    const rows = (await engine.runQuery("wallet/askCheckins:mine", { wallet: WALLET })) as Array<{ id: string }>
    await engine.runMutation("wallet/askCheckins:update", { wallet: WALLET, id: rows[1]!.id, change: "pause" })
    const fires = async () =>
      ((await engine.runQuery("wallet/notifications:list", { wallet: WALLET })) as Array<{ kind: string; title: string }>).filter((row) => row.kind === "ask-checkin")
    expect(await fires()).toEqual([])
    now += 60_000
    await engine.runMutation("prices:upsertPrices", { rows: [ethQuote(2_950, now)] })
    expect((await fires()).map((row) => row.title)).toEqual(["ETH price below $3000"])
  })

  it("fires a health check-in on a loop's health at today's price (#73: lowest 1.81, set below 1.9, never fired)", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const market = getMultiplyMarketById("crv-crvusd")!
    const priceUsd = market.collateralAsset.priceUsd
    // A loop at 1.81 by today's price: no Borrow debt, so no risk snapshot, as a starter Sandbox wallet has.
    const debtValueUsd = 10_000
    const collateralAmount = (1.81 * debtValueUsd) / (priceUsd * market.risk.liquidationThreshold)
    const loop = { wallet: WALLET, product: "multiply", marketSlug: "crv-crvusd", status: "open", collateralAmount, debtValueUsd, healthFactor: 3, openedAt: NOW - 1, lastUpdatedAt: NOW - 1 }
    const engine = engineWith({ positions: [loop] })
    await engine.runMutation("wallet/askCheckins:create", { wallet: WALLET, key: "hf", kind: "health", direction: "below", threshold: 1.9 })
    const feed = (await engine.runQuery("wallet/notifications:list", { wallet: WALLET })) as Array<{ kind: string; title: string; body: string }>
    expect(feed.filter((row) => row.kind === "ask-checkin")).toEqual([expect.objectContaining({ title: "Lowest health factor of all positions below 1.9", body: "Now 1.81." })])
  })

  it("follows the one loop it names, not the lowest of all positions", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const loopAt = (id: string, health: number) => {
      const market = getMultiplyMarketById(id)!
      const collateralAmount = (health * 10_000) / (market.collateralAsset.priceUsd * market.risk.liquidationThreshold)
      return { wallet: WALLET, product: "multiply", marketSlug: id, status: "open", collateralAmount, debtValueUsd: 10_000, healthFactor: 3, openedAt: NOW - 1, lastUpdatedAt: NOW - 1 }
    }
    // Priced by the catalogue, as the loop above: no quote row is stored.
    const engine = engineWith({ positions: [loopAt("crv-crvusd", 1.2), loopAt(OTHER_LOOP, 2.4)] })
    const set = (key: string, marketId: string, threshold: number) =>
      engine.runMutation("wallet/askCheckins:create", { wallet: WALLET, key, kind: "health", direction: "below", threshold, position: { product: "loop", marketId, label: `${marketId} loop` } })
    await set("a", OTHER_LOOP, 2)
    await set("b", OTHER_LOOP, 2.5)
    await set("c", "closed-loop", 5)
    const feed = (await engine.runQuery("wallet/notifications:list", { wallet: WALLET })) as Array<{ kind: string; title: string; body: string }>
    expect(feed.filter((row) => row.kind === "ask-checkin")).toEqual([
      expect.objectContaining({ title: `${OTHER_LOOP} loop health factor below 2.5`, body: "Now 2.40." }),
    ])
  })

  it("deletes one", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const engine = engineWith()
    await engine.runMutation("wallet/askCheckins:create", { wallet: WALLET, key: "h", kind: "health", direction: "below", threshold: 1.5 })
    const [row] = (await engine.runQuery("wallet/askCheckins:mine", { wallet: WALLET })) as Array<{ id: string; description: string }>
    expect(row!.description).toBe("Lowest health factor of all positions below 1.5")
    expect(await engine.runMutation("wallet/askCheckins:update", { wallet: WALLET, id: row!.id, change: "delete" })).toMatchObject({ ok: true })
    expect(await engine.runQuery("wallet/askCheckins:mine", { wallet: WALLET })).toEqual([])
  })
})

describe("a fired check-in in the bell's digest", () => {
  it("shows under Needs you until read", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const engine = engineWith({ tokenPrices: [ethQuote(3_400, NOW - 60_000)] })
    await engine.runMutation("wallet/askCheckins:create", { wallet: WALLET, key: "d", kind: "price", symbol: "eth", direction: "above", threshold: 1 })
    const digest = () => engine.runQuery("wallet/notifications:digest", { wallet: WALLET }) as Promise<{ needs: Array<{ kind: string; subject: string; detail?: string }> }>
    expect((await digest()).needs.filter((item) => item.kind === "checkin")).toEqual([
      expect.objectContaining({ subject: "ETH price above $1", detail: "Now $3,400.00." }),
    ])
    await engine.runMutation("wallet/notifications:markAllRead", { wallet: WALLET })
    expect((await digest()).needs.filter((item) => item.kind === "checkin")).toEqual([])
  })
})
