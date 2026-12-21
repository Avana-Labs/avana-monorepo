/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import {
  selectStarterMarkets,
  STARTER_LIQUID_TOKENS,
  STARTER_PLEDGED_POOLS,
  starterPledgedUsd,
  starterHistoryAt,
} from "@sandbox/app/lib/sandbox-engine/sandbox/onboarding"
import { resolveProductRuntimeScope } from "@sandbox/app/lib/avana-session/product-runtime-scope"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"

/** The Sandbox wallet as the starter claim opens it: what a new Sandbox user can do first. */

let engine: SandboxEngine

const seedRows = (): any[] => (Array.isArray(seed) ? seed : Object.values(seed as object).flat()).filter(Boolean)

beforeAll(async () => {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
}, 60_000)

describe("Sandbox starter wallet", () => {
  it("holds about half of every Borrow pool table as wallet LP, some also pledged", async () => {
    const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
    const unpledged = buckets.borrow.filter((row: any) => row.state === "poolAvailable")
    const pledged = buckets.borrow.filter((row: any) => row.state === "collateral")
    expect(pledged).toHaveLength(STARTER_PLEDGED_POOLS)
    for (const row of unpledged) expect(row.valueUsd).toBeGreaterThan(0)
    const held = new Set(unpledged.map((row: any) => row.marketId))
    const groups = new Map<string, string[]>()
    for (const pool of seedRows().filter((row) => row.scope === "pool")) {
      groups.set(pool.spokeId, [...(groups.get(pool.spokeId) ?? []), pool.slug])
    }
    for (const [spoke, slugs] of groups) {
      expect(slugs.filter((slug) => held.has(slug)).length, spoke).toBe(Math.ceil(slugs.length / 2))
    }
  })

  it("holds about half the Earn assets in the wallet", async () => {
    const lend = seedRows().filter((row) => row.scope === "lend").map((row) => row.slug)
    const held = STARTER_LIQUID_TOKENS.filter((token) => lend.includes(token.id))
    expect(held.length).toBeGreaterThanOrEqual(Math.floor(lend.length / 2))
    expect(held.length).toBeLessThanOrEqual(Math.ceil(lend.length / 2) + 1)
  })

  it("picks every second pool and Loop by slug, and every Earn market", () => {
    const markets = ["p-a", "p-b", "p-c", "q-a", "q-b", "m-a", "m-b"].map((slug) => ({
      slug,
      scope: slug.startsWith("m") ? "multiply" : "pool",
      spokeId: slug[0],
    }))
    const picked = selectStarterMarkets([...markets, { slug: "usdc", scope: "lend" }]).map((m) => m.slug)
    expect(picked.sort()).toEqual(["m-a", "p-a", "p-c", "q-a", "usdc"])
  })

  // The sixth starter Loop was dated a day after the claim: every starter leg sits before it, in order.
  it("dates every starter leg before the claim, oldest first", () => {
    const now = Date.UTC(2026, 11, 2, 12)
    for (const bucket of ["asset", "pool", "lend", "multiply"] as const) {
      const times = Array.from({ length: 8 }, (_, index) => starterHistoryAt(now, bucket, index))
      expect(times.every((at) => at < now)).toBe(true)
      expect(times.every((at, index) => index === 0 || at > times[index - 1]!)).toBe(true)
    }
  })

  // A fresh tab opened on these pages loads the wallet's Sandbox sessions, so its Activity is there at once.
  it("loads the wallet's sessions on /portfolio (also at its old address /dashboard) and /rewards", () => {
    expect(resolveProductRuntimeScope("/portfolio")).toMatchObject({ walletSession: true, rewards: true })
    expect(resolveProductRuntimeScope("/dashboard")).toEqual(resolveProductRuntimeScope("/portfolio"))
    expect(resolveProductRuntimeScope("/rewards")).toMatchObject({ walletSession: true, rewards: true })
  })

  it("pledges half of the first pools' LP and keeps the rest in the wallet", () => {
    expect(starterPledgedUsd(0, 1, 100)).toBe(100)
    expect(starterPledgedUsd(0, 45, 100)).toBe(50)
    expect(starterPledgedUsd(STARTER_PLEDGED_POOLS, 45, 100)).toBe(0)
  })

  it("stakes only in the listed Umbrella reserves (GHO, USDC, USDT)", async () => {
    const positions = engine.db.dumpTables(["positions"]).tables.positions as any[]
    const umbrella = positions.filter((row) => row.product === "umbrella")
    expect(umbrella.length).toBeGreaterThan(0)
    for (const row of umbrella) expect(["gho", "usdc", "usdt"]).toContain(row.marketSlug)
  })
})
