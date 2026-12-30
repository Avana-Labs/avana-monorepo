// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Health reports past one mutation or one post: every account below its level is told once, and an account re-arms only
// when the page that covers it leaves it out.
import { convexTest } from "convex-test"
import { expect, test } from "vitest"
import { internal } from "../../convex/_generated/api"
import { HEALTH_PAGE, healthPages } from "../../convex/alerts"
import { healthAccountKey, parseHealthReport } from "../../convex/lib/keeperHealth"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`
const LOW = "1200000000000000000"
/** Accounts on three Spokes, the report's order not theirs. */
const accounts = Array.from({ length: 450 }, (_, i) => ({ spoke: addr(1 + (i % 3)), proxy: addr(1_000 + i), healthFactorWad: LOW }))

function setup() {
  const t = convexTest(schema, modules)
  const seed = () =>
    t.run(async (ctx) => {
      for (const a of accounts) await ctx.db.insert("accounts", { chainId: 1, spoke: a.spoke, proxy: a.proxy, wallet: a.proxy, integrationId: 1, marketId: "1", blockNumber: "1" })
    })
  const apply = async (report: Parameters<typeof healthPages>[0]) => {
    let notified = 0
    for (const page of healthPages(report)) notified += (await t.mutation(internal.alerts.applyHealth, page)).notified
    return notified
  }
  const watched = () => t.run((ctx) => ctx.db.query("healthWatch").collect())
  return { t, seed, apply, watched }
}

test("a long report is applied in pages: everyone below their level is told, once", async () => {
  const { seed, apply, watched } = setup()
  await seed()
  expect(healthPages({ chainId: 1, block: "1", accounts }).map((p) => p.accounts.length)).toEqual([HEALTH_PAGE, HEALTH_PAGE, 50])
  expect(await apply({ chainId: 1, block: "1", accounts })).toBe(450)
  expect(await watched()).toHaveLength(450)
  // The next report says the same: no page mistakes another page's accounts for recovered ones.
  expect(await apply({ chainId: 1, block: "2", accounts })).toBe(0)
  expect(await watched()).toHaveLength(450)
})

test("one page of a report re-arms only the accounts in its own stretch", async () => {
  const { seed, apply, watched } = setup()
  await seed()
  await apply({ chainId: 1, block: "1", accounts })
  const sorted = [...accounts].sort((a, b) => (healthAccountKey(a) < healthAccountKey(b) ? -1 : 1))
  const [after, through] = [healthAccountKey(sorted[99]!), healthAccountKey(sorted[349]!)]
  // The stretch crosses three Spokes and reports none: its 250 accounts recovered, the other 200 were not looked at.
  await apply({ chainId: 1, block: "2", accounts: [], range: { after, through } })
  const left = (await watched()).map(healthAccountKey).sort()
  expect(left).toEqual([...sorted.slice(0, 100), ...sorted.slice(350)].map(healthAccountKey))
  await apply({ chainId: 1, block: "3", accounts: [] })
  expect(await watched()).toEqual([])
})

test("a watched account's health factor follows each report, to the cent", async () => {
  const { t, apply, watched } = setup()
  const [spoke, proxy] = [addr(1), addr(9_000)]
  await t.run((ctx) => ctx.db.insert("accounts", { chainId: 1, spoke, proxy, wallet: proxy, integrationId: 1, marketId: "1", blockNumber: "1" }))
  const report = (block: string, healthFactorWad: string) => apply({ chainId: 1, block, accounts: [{ spoke, proxy, healthFactorWad }] })
  expect(await report("1", LOW)).toBe(1)
  expect((await watched()).map((r) => r.healthFactor)).toEqual([1.2])
  // Still under the level (no new alert), but lower: the drawer and banner must read the new figure.
  expect(await report("2", "1150000000000000000")).toBe(0)
  expect((await watched()).map((r) => [r.healthFactor, r.block])).toEqual([[1.15, "2"]])
  // A move under a cent is not written.
  await report("3", "1150400000000000000")
  expect((await watched()).map((r) => [r.healthFactor, r.block])).toEqual([[1.15, "2"]])
  // Under 1.05 the risk alert is sent once and the figure moves with it.
  expect(await report("4", "1040000000000000000")).toBe(1)
  expect((await watched()).map((r) => [r.healthFactor, r.riskNotified])).toEqual([[1.04, true]])
})

test("a post's range is read, and refused when it does not hold the post's accounts", () => {
  const [a, b, c] = [1, 2, 3].map((n) => ({ spoke: addr(1), proxy: addr(n), healthFactorWad: LOW }))
  const post = (range: unknown) => parseHealthReport(JSON.stringify({ chainId: 1, block: "1", accounts: [b], range }))
  expect(post(undefined)).not.toHaveProperty("range")
  expect(post({ after: healthAccountKey(a!), through: healthAccountKey(c!) })?.range).toEqual({ after: healthAccountKey(a!), through: healthAccountKey(c!) })
  expect(post({})?.range).toEqual({})
  expect(post({ after: healthAccountKey(b!) })).toBeNull()
  expect(post({ through: healthAccountKey(a!) })).toBeNull()
  expect(post({ after: healthAccountKey(c!), through: healthAccountKey(a!) })).toBeNull()
  expect(post({ after: "0x1" })).toBeNull()
})
