import { describe, expect, it } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import { PRICE_INVALID_AFTER_MS } from "../prices"
import { validatedTokenPriceUsd } from "../sandbox/oraclePrice"

const WALLET = "0x0000000000000000000000000000000000000a11"
const START = Date.UTC(2026, 11, 4, 12)
const TEN_MINUTES = 10 * 60 * 1000

function emptyEngine() {
  const indexes: IndexMap = {}
  for (const [table, definition] of Object.entries(schema.tables)) {
    indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
  }
  const db = new MemoryDatabase(indexes)
  return { db, engine: new SandboxEngine(db, WALLET) }
}

const ghoQuote = (at: number) => ({
  symbol: "gho",
  llamaId: "ethereum:0x40D16FC0246aD3160Ccc09B8D0D3A2cD28aE6C2f",
  priceUsd: 0.9992,
  confidence: 0.99,
  source: "defillama",
  sourceUpdatedAt: at,
  fetchedAt: at,
  snapshotAt: at,
  status: "fresh" as const,
  updatedAt: at,
})

describe("a quote that never moves", () => {
  it("keeps GHO priced at $1 through an hour of identical refreshes", async () => {
    const { db, engine } = emptyEngine()
    for (let at = START; at <= START + 6 * TEN_MINUTES; at += TEN_MINUTES) {
      const result = await engine.runMutation("prices:upsertPrices", { rows: [ghoQuote(at)] })
      expect(result.written).toBe(at === START ? 1 : 0)
    }
    const now = START + 6 * TEN_MINUTES + 1
    expect(now - START).toBeGreaterThan(PRICE_INVALID_AFTER_MS)
    const row = db.dumpTables(["tokenPrices"]).tables.tokenPrices
    const gho = Object.values(row as Record<string, { symbol: string; priceUsd: number; updatedAt: number }>).find(
      (r) => r.symbol === "gho",
    )
    expect(gho?.priceUsd).toBe(1)
    expect(gho?.updatedAt).toBe(START + 6 * TEN_MINUTES)
    const ctx = { db: engine.db } as unknown as Parameters<typeof validatedTokenPriceUsd>[0]
    await expect(validatedTokenPriceUsd(ctx, "gho", now)).resolves.toBe(1)
  })
})
