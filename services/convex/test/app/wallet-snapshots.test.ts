// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Portfolio 2's wallet snapshots (wallet/snapshots.ts): the signed-in wallet records a point after every change and
// hourly, days older than a week fold to their last point, only its own session writes or reads them, and bad figures
// are refused.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, describe, expect, test, vi } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const A = "0x00000000000000000000000000000000000000a1"
const B = "0x00000000000000000000000000000000000000b2"
const DAY = 86_400_000
const NOON = Date.UTC(2026, 11, 2, 12)

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

const figures = (netValueUsd: number, lowestHealthFactor: number | null = 1.8) => ({
  netValueUsd,
  suppliedUsd: 1_000,
  borrowedUsd: 400,
  lowestHealthFactor,
})

afterEach(() => {
  vi.useRealTimers()
})

describe("wallet snapshots", () => {
  test("keeps a point per write the same day, merges a resend within seconds, lists them oldest first", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const t = harness()
    const asA = t.withIdentity({ subject: A })
    vi.setSystemTime(NOON - DAY)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(100) })
    vi.setSystemTime(NOON)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(150) })
    vi.setSystemTime(NOON + 3_000)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(160) })
    vi.setSystemTime(NOON + 3_600_000)
    const { day } = await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(175, null) })
    expect(day).toBe(NOON + 3_600_000)

    const rows = await asA.query(api.wallet.snapshots.list, { wallet: A })
    expect(rows.map((row) => [row.day, row.netValueUsd, row.lowestHealthFactor])).toEqual([
      [NOON - DAY, 100, 1.8],
      [NOON + 3_000, 160, 1.8],
      [NOON + 3_600_000, 175, null],
    ])
  })

  // The hero's Pledged and Staked follow the chart's hover: a point keeps them when sent; an older row has neither.
  test("keeps pledged and staked when sent, and lists a row without them as it was", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const t = harness()
    const asA = t.withIdentity({ subject: A })
    vi.setSystemTime(NOON - DAY)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(100) })
    vi.setSystemTime(NOON)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(150), pledgedUsd: 2_500, stakedUsd: 5_000 })
    const rows = await asA.query(api.wallet.snapshots.list, { wallet: A })
    expect(rows[0]).not.toHaveProperty("pledgedUsd")
    expect(rows[0]).not.toHaveProperty("stakedUsd")
    expect(rows[1]).toMatchObject({ netValueUsd: 150, pledgedUsd: 2_500, stakedUsd: 5_000 })
  })

  test("folds days older than a week to their last point", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const t = harness()
    const asA = t.withIdentity({ subject: A })
    vi.setSystemTime(NOON - 8 * DAY)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(1) })
    vi.setSystemTime(NOON - 8 * DAY + 3_600_000)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(2) })
    vi.setSystemTime(NOON)
    await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(3) })
    expect((await asA.query(api.wallet.snapshots.list, { wallet: A })).map((row) => row.netValueUsd)).toEqual([2, 3])
  })

  test("lists only the asked days", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const t = harness()
    const asA = t.withIdentity({ subject: A })
    for (const daysAgo of [40, 10, 0]) {
      vi.setSystemTime(NOON - daysAgo * DAY)
      await asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(daysAgo) })
    }
    vi.setSystemTime(NOON)
    expect((await asA.query(api.wallet.snapshots.list, { wallet: A, days: 30 })).map((row) => row.netValueUsd)).toEqual([10, 0])
    expect(await asA.query(api.wallet.snapshots.list, { wallet: A })).toHaveLength(3)
  })

  test("only the wallet's own session writes or reads its rows", async () => {
    const t = harness()
    await expect(t.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(1) })).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(
      t.withIdentity({ subject: B }).mutation(api.wallet.snapshots.record, { wallet: A, ...figures(1) }),
    ).rejects.toThrow(/WALLET_MISMATCH/)

    await t.withIdentity({ subject: A }).mutation(api.wallet.snapshots.record, { wallet: A, ...figures(1) })
    expect(await t.query(api.wallet.snapshots.list, { wallet: A })).toEqual([])
    expect(await t.withIdentity({ subject: B }).query(api.wallet.snapshots.list, { wallet: A })).toEqual([])
    expect(await t.withIdentity({ subject: A }).query(api.wallet.snapshots.list, { wallet: A.toUpperCase().replace("0X", "0x") })).toHaveLength(1)
  })

  test("refuses figures that are not numbers, out of range or a health factor at or below zero", async () => {
    const asA = harness().withIdentity({ subject: A })
    const bad = [
      { ...figures(Number.NaN) },
      { ...figures(1), suppliedUsd: -1 },
      { ...figures(1), borrowedUsd: Number.POSITIVE_INFINITY },
      { ...figures(2e12) },
      { ...figures(1, 0) },
      { ...figures(1, -2) },
      { ...figures(1), pledgedUsd: -1 },
      { ...figures(1), stakedUsd: Number.NaN },
    ]
    for (const args of bad) {
      await expect(asA.mutation(api.wallet.snapshots.record, { wallet: A, ...args })).rejects.toThrow(/INVALID_SNAPSHOT/)
    }
    // Net value below zero is real (debt above everything held).
    await expect(asA.mutation(api.wallet.snapshots.record, { wallet: A, ...figures(-50) })).resolves.toEqual(expect.objectContaining({ day: expect.any(Number) }))
  })
})
