/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { starterHistoryAt, starterUnpledgedLpIndex } from "@sandbox/app/lib/sandbox-engine/sandbox/onboarding"
import { resolveProductRuntimeScope } from "@sandbox/app/lib/avana-session/product-runtime-scope"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"

/** The Sandbox wallet as the starter claim opens it: what a new Sandbox user can do first. */

let engine: SandboxEngine

beforeAll(async () => {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
}, 60_000)

describe("Sandbox starter wallet", () => {
  it("holds one unpledged starter LP to Pledge, besides pledged collateral to Borrow against", async () => {
    const buckets = (await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
    const unpledged = buckets.borrow.filter((row: any) => row.state === "poolAvailable")
    const pledged = buckets.borrow.filter((row: any) => row.state === "collateral")
    expect(unpledged).toHaveLength(1)
    expect(unpledged[0].valueUsd).toBeGreaterThan(0)
    expect(unpledged[0].amount).toBeGreaterThan(0)
    expect(pledged.length).toBeGreaterThan(0)
    expect(pledged.map((row: any) => row.marketId)).not.toContain(unpledged[0].marketId)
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
    expect(starterUnpledgedLpIndex(8)).toBe(7)
    expect(starterUnpledgedLpIndex(2)).toBe(1)
    expect(starterUnpledgedLpIndex(1)).toBe(-1)
    expect(starterUnpledgedLpIndex(0)).toBe(-1)
  })

  it("stakes only in the listed Umbrella reserves (GHO, USDC, USDT)", async () => {
    const positions = engine.db.dumpTables(["positions"]).tables.positions as any[]
    const umbrella = positions.filter((row) => row.product === "umbrella")
    expect(umbrella.length).toBeGreaterThan(0)
    for (const row of umbrella) expect(["gho", "usdc", "usdt"]).toContain(row.marketSlug)
  })
})
