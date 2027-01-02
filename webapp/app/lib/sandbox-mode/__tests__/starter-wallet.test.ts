/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { STARTER_PLEDGED_POOLS } from "@sandbox/app/lib/sandbox-engine/sandbox/onboarding"
import { STARTER_BUCKETS } from "@sandbox/app/lib/sandbox-engine/sandbox/starterAllocation"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"

/** The Sandbox wallet as the starter claim opens it: what a new Sandbox user can do first. */

let engine: SandboxEngine

const seedRows = (): any[] => (Array.isArray(seed) ? seed : Object.values(seed as object).flat()).filter(Boolean)

beforeAll(async () => {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
}, 60_000)

describe("Sandbox starter wallet", () => {
  it("holds about half of every Borrow pool table, each pool either pledged in full or in the wallet in full", async () => {
    const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
    const unpledged = buckets.borrow.filter((row: any) => row.state === "poolAvailable")
    const pledged = buckets.borrow.filter((row: any) => row.state === "collateral")
    expect(pledged).toHaveLength(STARTER_PLEDGED_POOLS)
    for (const row of [...unpledged, ...pledged]) expect(row.valueUsd).toBeGreaterThan(0)
    // Every pledged pool also sat in the wallet at the same value (half and half), so
    // Portfolio, the Borrow list, the pool page and Ask AI all read as one LP counted twice. No pool is in both lists,
    // and the two lists together are still the starter's $350,000 of LPs, each dollar once.
    const pledgedIds = new Set(pledged.map((row: any) => row.marketId))
    expect(unpledged.filter((row: any) => pledgedIds.has(row.marketId))).toEqual([])
    const sum = (rows: any[]) => rows.reduce((total, row) => total + row.valueUsd, 0)
    expect(sum(unpledged) + sum(pledged)).toBeCloseTo(STARTER_BUCKETS.collateral.amountUsd, 0)
    const held = new Set([...unpledged, ...pledged].map((row: any) => row.marketId))
    const groups = new Map<string, string[]>()
    for (const pool of seedRows().filter((row) => row.scope === "pool")) {
      groups.set(pool.spokeId, [...(groups.get(pool.spokeId) ?? []), pool.slug])
    }
    for (const [spoke, slugs] of groups) {
      expect(slugs.filter((slug) => held.has(slug)).length, spoke).toBe(Math.ceil(slugs.length / 2))
    }
  })

  // A starter deposit's receipt turned its dollars back into tokens at today's price (54,610.79
  // USDT for a position of 54,612.43), and a starter stake's read 8,001.89 USDC for 8,000.00 staked.
  it("stores the tokens each starter deposit and stake moved, for their receipts", async () => {
    const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
    const transactions = engine.db.dumpTables(["transactions"]).tables.transactions as any[]
    const deposits = transactions.filter((row) => row.product === "lend" && row.kind === "deposit")
    expect(deposits.length).toBeGreaterThan(0)
    for (const row of deposits) {
      const position = buckets.lend.find((lend: any) => lend.marketId === row.marketSlug && lend.state === "deposited")
      expect(row.tokenAmount, row.marketSlug).toBeCloseTo(position.amount, 6)
    }
    const stakes = transactions.filter((row) => row.product === "umbrella" && row.kind === "stake")
    expect(stakes.map((row) => [row.marketSlug, row.tokenAmount]).sort()).toEqual([["gho", 5_000], ["usdc", 8_000]])
  })

  it("stakes only in the listed Umbrella reserves (GHO, USDC, USDT)", async () => {
    const positions = engine.db.dumpTables(["positions"]).tables.positions as any[]
    const umbrella = positions.filter((row) => row.product === "umbrella")
    expect(umbrella.length).toBeGreaterThan(0)
    for (const row of umbrella) expect(["gho", "usdc", "usdt"]).toContain(row.marketSlug)
  })

  it("opens the same wallet when the boot pauses between its steps", async () => {
    let pauses = 0
    const paused = await bootEngine({
      seed: seed as never,
      wallet: SANDBOX_WALLET,
      pause: async () => {
        pauses += 1
        await new Promise((resolve) => setTimeout(resolve, 0))
      },
    })
    expect(pauses).toBeGreaterThanOrEqual(5)
    const read = (at: SandboxEngine) => at.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })
    const values = (buckets: any) =>
      Object.fromEntries(Object.entries(buckets).map(([key, rows]) => [key, Array.isArray(rows) ? rows.length : rows]))
    expect(values(await read(paused))).toEqual(values(await read(engine)))
  }, 60_000)
})
