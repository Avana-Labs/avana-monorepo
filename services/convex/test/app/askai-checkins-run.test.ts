// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { sameActiveCheckin, sandboxCheckin, watchedPosition } from "../../convex/lib/askAI/actionTools"
import { ammProtocolOf } from "../../convex/ingest/apply"
import { watchablePositions, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { fixtureMarkets } from "@avana/services-common/fixtures"

/**
 * Ask AI check-ins end to end, as the chat makes them (createForWallet, the turn's stamped wallet) and as the 10-minute
 * cron checks them (askAICheckins.run): a crossing writes one in-app notification, once per 6 hours, and a paused or
 * deleted one never fires.
 */
const modules = import.meta.glob("../../convex/**/*.*s")
const newT = () => convexTest(schema, modules)
const settle = (t: ReturnType<typeof newT>) => t.finishAllScheduledFunctions(vi.runAllTimers)
const WALLET = "0xAbC0000000000000000000000000000000000001"
const HOUR = 3_600_000

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const notes = (t: ReturnType<typeof newT>) =>
  t.run((ctx) => ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", WALLET.toLowerCase())).collect())

describe("Ask AI check-ins: made in the chat, fired by the cron", () => {
  test("a price watch fires once when crossed, again only after 6 hours", async () => {
    const t = newT()
    await t.run((ctx) =>
      ctx.db.insert("tokenPrices", { symbol: "eth", llamaId: "coingecko:ethereum", priceUsd: 2_000, source: "defillama", status: "fresh", updatedAt: Date.now() }),
    )
    const made = await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "price", symbol: "ETH", direction: "below", threshold: 2_500 })
    expect(made).toMatchObject({ ok: true, description: "ETH price below $2500" })
    expect(await t.query(internal.askAICheckins.listForWallet, { wallet: WALLET })).toHaveLength(1)

    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 1 })
    await settle(t)
    const first = await notes(t)
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ kind: "ask-checkin", title: "ETH price below $2500", body: "Now $2000.00.", href: "/ask" })

    // The next cron runs (every 10 minutes) do not repeat it.
    vi.advanceTimersByTime(HOUR)
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 0 })
    vi.advanceTimersByTime(6 * HOUR)
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 1 })
    expect(await notes(t)).toHaveLength(2)
  })

  // QA 24 Dec: the notification's "Open chat" opened a new chat, not the one that set the check-in.
  test("a check-in set in a chat links its notification to that chat", async () => {
    const t = newT()
    await t.run((ctx) =>
      ctx.db.insert("tokenPrices", { symbol: "eth", llamaId: "coingecko:ethereum", priceUsd: 2_000, source: "defillama", status: "fresh", updatedAt: Date.now() }),
    )
    const turnId = await t.run((ctx) =>
      ctx.db.insert("askAITurns", {
        ownerSubject: "ask-guest:checkin-chat",
        threadId: "thread_checkin_chat",
        promptMessageId: "prompt",
        prompt: "Tell me when ETH drops below 2500",
        status: "running",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
    await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "price", symbol: "eth", direction: "below", threshold: 2_500, turnId })
    await t.mutation(internal.askAICheckins.run, {})
    await settle(t)
    expect((await notes(t))[0]).toMatchObject({ kind: "ask-checkin", href: "/ask?chat=thread_checkin_chat" })
  })

  test("not crossed, paused or deleted: nothing fires", async () => {
    const t = newT()
    await t.run((ctx) =>
      ctx.db.insert("tokenPrices", { symbol: "eth", llamaId: "coingecko:ethereum", priceUsd: 2_000, source: "defillama", status: "fresh", updatedAt: Date.now() }),
    )
    await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "price", symbol: "eth", direction: "above", threshold: 3_000 })
    const paused = await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "price", symbol: "eth", direction: "below", threshold: 2_500 })
    const deleted = await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "price", symbol: "eth", direction: "below", threshold: 2_400 })
    if (!paused.ok || !deleted.ok) throw new Error("not created")
    expect(await t.mutation(internal.askAICheckins.updateForWallet, { wallet: WALLET, id: paused.id, change: "pause" })).toMatchObject({ ok: true })
    expect(await t.mutation(internal.askAICheckins.updateForWallet, { wallet: WALLET, id: deleted.id, change: "delete" })).toMatchObject({ ok: true })
    // Someone else's wallet cannot change it.
    expect(await t.mutation(internal.askAICheckins.updateForWallet, { wallet: "0x0000000000000000000000000000000000000002", id: paused.id, change: "resume" })).toMatchObject({ ok: false })
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 0 })
    expect(await notes(t)).toHaveLength(0)
  })

  test("a health factor watch reads the Portfolio's lowest health factor", async () => {
    const t = newT()
    await t.run((ctx) =>
      ctx.db.insert("walletSnapshots", { wallet: WALLET.toLowerCase(), day: Date.now(), netValueUsd: 1_000, suppliedUsd: 2_000, borrowedUsd: 1_000, lowestHealthFactor: 1.4, recordedAt: Date.now() }),
    )
    await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "health", direction: "below", threshold: 1.5 })
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 1 })
    await settle(t)
    expect((await notes(t))[0]).toMatchObject({ title: "Lowest health factor of all positions below 1.5", body: "Now 1.40." })
  })

  // Fixes item 31: a watch on one loop followed the lowest of all positions.
  test("a health watch on one loop follows that loop's own account", async () => {
    const t = newT()
    const owner = WALLET.toLowerCase()
    await t.run(async (ctx) => {
      await ctx.db.insert("walletSnapshots", { wallet: owner, day: Date.now(), netValueUsd: 1_000, suppliedUsd: 2_000, borrowedUsd: 1_000, lowestHealthFactor: 1.1, recordedAt: Date.now() })
      const m = fixtureMarkets[0]!
      await ctx.db.insert("markets", { ...m, tickLower: m.bandLower, tickUpper: m.bandUpper, ammProtocol: ammProtocolOf("uniswap-v3"), slug: "my-pool", collateralFactorBps: 8_000, updatedAt: 0 } as never)
      const key = { chainId: m.chainId, spoke: m.spoke, proxy: "0x00000000000000000000000000000000000000aa", wallet: owner, integrationId: m.integrationId, marketId: m.marketId }
      await ctx.db.insert("accounts", { ...key, blockNumber: "1" } as never)
      await ctx.db.insert("positions", { ...key, collateralUnits: "1", collateralUsd8: "300000000000", debtUsd8: "100000000000", blockNumber: "1", updatedAt: 1 } as never)
    })
    const position = { product: "loop" as const, marketId: "my-pool--gho", label: "Stable · USDC / GHO loop" }
    await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "health", direction: "below", threshold: 2, position })
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 0 })
    await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "health", direction: "below", threshold: 2.5, position })
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 2, fired: 1 })
    await settle(t)
    expect((await notes(t))[0]).toMatchObject({ title: "Stable · USDC / GHO loop health factor below 2.5", body: "Now 2.40." })
  })

  test("a rate watch reads the best Aave supply APY for the token", async () => {
    const t = newT()
    await t.run(async (ctx) => {
      for (const [key, apy] of [["v3:1:usdc", 4.2], ["v3:8453:usdc", 5.1]] as const)
        await ctx.db.insert("askAIMarketSnapshots", { source: "aave", kind: "lending_market", key, payload: { symbol: "USDC", supplyApyPct: apy }, fetchedAt: Date.now() })
    })
    await t.mutation(internal.askAICheckins.createForWallet, { wallet: WALLET, kind: "rate", symbol: "usdc", direction: "above", threshold: 5 })
    expect(await t.mutation(internal.askAICheckins.run, {})).toEqual({ checked: 1, fired: 1 })
    await settle(t)
    expect((await notes(t))[0]).toMatchObject({ title: "USDC rate above 5%", body: "Now 5.10." })
  })
})

describe("Ask AI check-ins in the Sandbox", () => {
  test("names the one loop or loan the user asked about, and refuses one they do not hold", () => {
    const held = watchablePositions({
      loops: [{ pair: "Stable · USDC / GHO", collateralUsd: 3, debtUsd: 1, debtSymbol: "GHO", marketId: "usdc-gho" }],
      borrow: [
        { venue: "Uniswap", marketId: "weth-usdc", pair: "WETH / USDC", collateralUsd: 3, debtUsd: 1, availableUsd: 1, debts: [] },
        { venue: "Uniswap", marketId: "no-debt", pair: "A / B", collateralUsd: 3, debtUsd: 0, availableUsd: 1, debts: [] },
      ],
    } as unknown as SandboxSnapshot)
    expect(held.map((row) => row.label)).toEqual(["Stable · USDC / GHO loop", "WETH / USDC loan"])
    const input = { kind: "health" as const, direction: "below" as const, threshold: 1.5 }
    const loop = watchedPosition({ ...input, position: "my GHO/USDC loop" }, held)
    expect(sandboxCheckin(input, loop!.position)).toMatchObject({
      checkin: { kind: "health", position: { product: "loop", marketId: "usdc-gho" } },
      description: "Stable · USDC / GHO loop health factor below 1.5",
    })
    const named = (position: string) => watchedPosition({ ...input, position }, held)
    for (const words of ["usdc-gho", "my loop", "USDC loop"]) expect(named(words)?.position?.product, words).toBe("loop")
    for (const words of ["my WETH loan", "ETH", "mon emprunt USDC"]) expect(named(words)?.position?.marketId, words).toBe("weth-usdc")
    expect(named("USDC")?.refused?.message).toMatch(/^More than one position fits: .*loop; .*loan\. Ask which one/)
    expect(named("my ETH/USDT loop")?.refused?.message).toContain("They hold no such position")
    expect(watchedPosition(input, held)).toBeUndefined()
  })

  test("the tool hands the check-in to the Sandbox tab instead of asking for a wallet", async () => {
    expect(sandboxCheckin({ kind: "price", symbol: "ETH", direction: "above", threshold: 1 })).toMatchObject({
      ok: true,
      sandbox: true,
      checkin: { kind: "price", symbol: "eth", direction: "above", threshold: 1 },
      description: "ETH price above $1",
    })
    expect(sandboxCheckin({ kind: "price", direction: "above", threshold: 1 })).toMatchObject({ ok: false })
    expect(sandboxCheckin({ kind: "health", direction: "below", threshold: 1.5 })).toMatchObject({ ok: true, description: "Lowest health factor of all positions below 1.5" })
  })

  test("the result tells the reply that it is set, and the same one is never added twice", () => {
    const made = sandboxCheckin({ kind: "price", symbol: "ETH", direction: "below", threshold: 1400 })
    expect(made).toMatchObject({ ok: true, say: expect.stringContaining("IS set") })
    const row = { description: "ETH price below $1400", paused: false }
    const again = sameActiveCheckin("ETH price below $1400", [row])
    expect(again).toMatchObject({ ok: true, alreadySet: true })
    // No `checkin` for the Sandbox tab to add.
    expect(again).not.toHaveProperty("checkin")
    expect(sameActiveCheckin("ETH price below $1400", [{ ...row, paused: true }])).toBeNull()
    expect(sameActiveCheckin("ETH price below $1300", [row])).toBeNull()
  })
})
