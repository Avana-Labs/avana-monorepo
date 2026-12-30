// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The notifications drawer's digest: positions against their own alert level, stuck and failed transactions with their
// receipt, rewards, rate moves from the rate-change notifications, and the critical moment.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { criticalOf, positionItems, rateMoveOf, supplyBrief } from "../../convex/lib/digest"
import { positionAlertBelow, sanitizePositionAlerts, DEFAULT_ALERTS } from "../../convex/lib/preferences"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0xabc0000000000000000000000000000000000001"
const SPOKE = `0x${"5".repeat(40)}`
const PROXY = `0x${"7".repeat(40)}`
const HASH = `0x${"22".repeat(32)}`

describe("digest helpers", () => {
  test("a position below its own level needs the wallet; below 1.1 it is the critical moment", () => {
    const { needs, watch } = positionItems([
      { key: "a", subject: "WBTC/USDC", href: "/borrow/collateral/a", healthFactor: 1.08, alertBelow: 1.5, at: 1 },
      { key: "b", subject: "ETH/USDC", href: "/borrow/collateral/b", healthFactor: 1.8, alertBelow: 1.5, at: 1 },
      { key: "c", subject: "GHO/USDC", href: "/borrow/collateral/c", healthFactor: 1.3, alertBelow: 1.25, at: 1 },
    ])
    expect(needs.map((n) => [n.kind, n.subject])).toEqual([["health-low", "WBTC/USDC"]])
    expect(watch.map((n) => n.subject)).toEqual(["ETH/USDC", "GHO/USDC"])
    expect(criticalOf(needs)?.subject).toBe("WBTC/USDC")
  })

  test("a rate-change body becomes a rate move; others are ignored", () => {
    const m = rateMoveOf({ _id: "x", body: "GHO borrow rate rose from 4.00% to 6.50%.", href: "/borrow", createdAt: 5 })
    expect(m).toMatchObject({ kind: "rate-move", subject: "GHO", side: "borrow", prevRatePct: 4, ratePct: 6.5 })
    expect(rateMoveOf({ _id: "y", body: "Something else", createdAt: 5 })).toBeNull()
  })

  test("Lend supplies give the brief a day of interest and the best performer", () => {
    expect(supplyBrief([])).toEqual({ earnedUsd: null, best: null })
    const brief = supplyBrief([
      { subject: "USDC", href: "/earn/assets/usdc", valueUsd: 3650, apyPct: 4 },
      { subject: "WETH", href: "/earn/assets/weth", valueUsd: 1000, apyPct: 2 },
      { subject: "DAI", href: "/earn/assets/dai", valueUsd: 0, apyPct: 9 },
    ])
    expect(brief.earnedUsd).toBeCloseTo((3650 * 0.04 + 1000 * 0.02) / 365, 9)
    expect(brief.best).toEqual({ subject: "USDC", apyPct: 4, href: "/earn/assets/usdc" })
  })

  test("per-position levels are bounded and fall back to the wallet's", () => {
    const kept = sanitizePositionAlerts([{ key: " a ", below: 1.3 }, { key: "", below: 2 }, { key: "a", below: 1.9 }])
    expect(kept).toEqual([{ key: "a", below: 2 }])
    expect(positionAlertBelow({ ...DEFAULT_ALERTS, positions: kept }, "a")).toBe(2)
    expect(positionAlertBelow(DEFAULT_ALERTS, "b")).toBe(2)
  })
})

describe("wallet/notifications:digest", () => {
  test("reads positions, transactions, rewards and rate moves, and gates on the wallet's session", async () => {
    const t = convexTest(schema, modules)
    const now = Date.now()
    await t.run(async (ctx) => {
      await ctx.db.insert("positions", { chainId: 1, spoke: SPOKE, proxy: PROXY, wallet: WALLET, integrationId: 1, marketId: "1", collateralUnits: "1", collateralUsd8: "100000000000", debtUsd8: "50000000000", blockNumber: "1", updatedAt: now })
      await ctx.db.insert("healthWatch", { chainId: 1, spoke: SPOKE, proxy: PROXY, wallet: WALLET, healthFactor: 1.04, healthNotified: true, riskNotified: true, block: "1", updatedAt: now })
      await ctx.db.insert("rewardAlerts", { wallet: WALLET, notified: true, updatedAt: now })
      await ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: HASH, kind: "repay", status: "pending", submittedAt: now - 10 * 60_000, open: true, checkedAt: 0, updatedAt: now })
      await ctx.db.insert("notifications", { wallet: WALLET, category: "borrow", kind: "rate-change", title: "GHO borrow rate rose", body: "GHO borrow rate rose from 4.00% to 6.50%.", href: "/borrow", dedupeKey: "rate:1", createdAt: now - 60_000 })
      await ctx.db.insert("walletProfiles", { wallet: WALLET, preferences: { name: "Maya" }, createdAt: now, updatedAt: now })
    })
    const d = await t.withIdentity({ subject: WALLET }).query(api.wallet.notifications.digest, { wallet: WALLET })
    expect(d.name).toBe("Maya")
    expect(d.needs.map((n) => n.kind)).toEqual(["liquidation-risk", "tx-pending", "rewards-ready"])
    expect(d.needs[1]?.href).toBe(`/activity/${HASH}`)
    expect(d.critical?.kind).toBe("liquidation-risk")
    expect(d.brief.rateMoves[0]).toMatchObject({ subject: "GHO", ratePct: 6.5 })
    await expect(t.query(api.wallet.notifications.digest, { wallet: WALLET })).rejects.toThrow()
  })

  test("a liquidation is listed even when no debt is left", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      await ctx.db.insert("notifications", { wallet: WALLET, category: "positions", kind: "liquidation", title: "Position liquidated", body: "", href: "/portfolio", dedupeKey: "liquidation:1", createdAt: Date.now() - 60_000 })
    })
    const d = await t.withIdentity({ subject: WALLET }).query(api.wallet.notifications.digest, { wallet: WALLET })
    expect(d.needs).toMatchObject([{ kind: "liquidated", href: "/portfolio" }])
    expect(d.critical).toBeNull()
  })
})
