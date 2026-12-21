/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import {
  isStarterUnpledgedLp,
  selectStarterMarkets,
  STARTER_LIQUID_TOKENS,
  STARTER_PLEDGED_POOLS,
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
  it("holds about half the Borrow pools: some pledged, the rest as wallet LPs to Pledge", async () => {
    const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
    const unpledged = buckets.borrow.filter((row: any) => row.state === "poolAvailable")
    const pledged = buckets.borrow.filter((row: any) => row.state === "collateral")
    expect(pledged).toHaveLength(STARTER_PLEDGED_POOLS)
    expect(unpledged.length).toBeGreaterThan(20)
    for (const row of unpledged) expect(row.valueUsd).toBeGreaterThan(0)
    const pools = seedRows().filter((row) => row.scope === "pool").length
    expect(pledged.length + unpledged.length).toBe(Math.ceil(pools / 2))
  })

  it("holds about half the Earn assets in the wallet", async () => {
    const lend = seedRows().filter((row) => row.scope === "lend").map((row) => row.slug)
    const held = STARTER_LIQUID_TOKENS.filter((token) => lend.includes(token.id))
    expect(held.length).toBeGreaterThanOrEqual(Math.floor(lend.length / 2))
    expect(held.length).toBeLessThanOrEqual(Math.ceil(lend.length / 2) + 1)
  })

  it("picks every second pool and Loop by slug, and every Earn market", () => {
    const markets = ["p-a", "p-b", "p-c", "m-a", "m-b"].map((slug) => ({ slug, scope: slug.startsWith("p") ? "pool" : "multiply" }))
    const picked = selectStarterMarkets([...markets, { slug: "usdc", scope: "lend" }]).map((m) => m.slug)
    expect(picked.sort()).toEqual(["m-a", "p-a", "p-c", "usdc"])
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

  it("seeds an unpledged LP only when another leg stays pledged", () => {
    expect(isStarterUnpledgedLp(0, 1)).toBe(false)
    expect(isStarterUnpledgedLp(1, 2)).toBe(true)
    expect(isStarterUnpledgedLp(0, 2)).toBe(false)
    expect(isStarterUnpledgedLp(STARTER_PLEDGED_POOLS - 1, 40)).toBe(false)
    expect(isStarterUnpledgedLp(STARTER_PLEDGED_POOLS, 40)).toBe(true)
  })

  it("stakes only in the listed Umbrella reserves (GHO, USDC, USDT)", async () => {
    const positions = engine.db.dumpTables(["positions"]).tables.positions as any[]
    const umbrella = positions.filter((row) => row.product === "umbrella")
    expect(umbrella.length).toBeGreaterThan(0)
    for (const row of umbrella) expect(["gho", "usdc", "usdt"]).toContain(row.marketSlug)
  })
})
