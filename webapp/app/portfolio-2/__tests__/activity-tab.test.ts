import { describe, expect, it } from "vitest"
import { activityRowInPeriod, activityRowMatches, periodStartMs } from "../tabs/activity-tab"

describe("every action is under one tab of its own", () => {
  const row = (product: string, kind: string) => ({ product, kind }) as Parameters<typeof activityRowMatches>[1]
  const tabsOf = (r: ReturnType<typeof row>) =>
    (["swap", "lend", "borrow", "loop", "umbrella", "rewards"] as const).filter((tab) => activityRowMatches(tab, r))

  it("lists Umbrella's stake, cooldown, unstake and claim under Umbrella alone", () => {
    for (const kind of ["stake", "startCooldown", "unstake", "claim"]) expect(tabsOf(row("lend", kind))).toEqual(["umbrella"])
    expect(tabsOf(row("borrow", "claim"))).toEqual(["borrow"])
    expect(tabsOf(row("rewards", "claim"))).toEqual(["rewards"])
  })

  it("lists every other action once, and test funds under All only", () => {
    expect(tabsOf(row("lend", "withdraw"))).toEqual(["lend"])
    expect(tabsOf(row("borrow", "withdraw"))).toEqual(["borrow"])
    expect(tabsOf(row("pool", "close"))).toEqual(["loop"])
    expect(tabsOf(row("pool", "grant"))).toEqual([])
    expect(tabsOf(row("wallet", "grant"))).toEqual([])
  })
})

describe("the time menu", () => {
  const now = Date.parse("2026-06-15T12:00:00Z")

  it("starts each period that many days back, and All time nowhere", () => {
    expect(periodStartMs("all", now)).toBeUndefined()
    expect(periodStartMs("day", now)).toBe(now - 86_400_000)
    expect(periodStartMs("week", now)).toBe(now - 7 * 86_400_000)
    expect(periodStartMs("month", now)).toBe(now - 30 * 86_400_000)
  })

  it("keeps a row from inside the period and drops an older one", () => {
    const since = periodStartMs("day", now)
    expect(activityRowInPeriod({ at: "2026-06-15T01:00:00Z" }, since)).toBe(true)
    expect(activityRowInPeriod({ at: "2026-06-13T12:00:00Z" }, since)).toBe(false)
    expect(activityRowInPeriod({ at: "2026-06-13T12:00:00Z" }, undefined)).toBe(true)
  })
})
