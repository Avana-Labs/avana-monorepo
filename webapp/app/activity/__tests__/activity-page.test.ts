import { describe, expect, it } from "vitest"
import { activityRowMatches, } from "../activity-page-client"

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
