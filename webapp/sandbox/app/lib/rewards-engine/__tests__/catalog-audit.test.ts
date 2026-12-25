import { describe, expect, it } from "vitest"
import { buildDefaultRewardsCatalog, evaluateTaskProgress } from "@sandbox/app/lib/rewards-engine"

const DAY_MS = 24 * 60 * 60 * 1000
const now = Date.UTC(2026, 5, 20)
const wallet = "wallet-rewards-audit"

function getTask(taskId: string) {
  const task = buildDefaultRewardsCatalog(now).find((entry) => entry.id === taskId)
  if (!task) throw new Error(`missing task ${taskId}`)
  return task
}

describe("rewards catalog audit", () => {
  it("keeps the catalog split at 9 new-user, 3 challenge, and 3 referral tasks", () => {
    const tasks = buildDefaultRewardsCatalog(now)

    expect(tasks.filter((task) => task.category === "new_user")).toHaveLength(9)
    expect(tasks.filter((task) => task.category === "challenge")).toHaveLength(3)
    expect(tasks.filter((task) => task.category === "referral")).toHaveLength(3)
  })

  it("builds expirations relative to the evaluation time instead of a fixed calendar anchor", () => {
    const baseline = Date.UTC(2026, 5, 20)
    const shifted = Date.UTC(2026, 7, 1)

    const baselineTask = buildDefaultRewardsCatalog(baseline).find((task) => task.id === "supply-5k-lend")
    const shiftedTask = buildDefaultRewardsCatalog(shifted).find((task) => task.id === "supply-5k-lend")

    expect(baselineTask?.expiresAt).toBe(baseline + 30 * DAY_MS)
    expect(shiftedTask?.expiresAt).toBe(shifted + 30 * DAY_MS)
  })

  it("tracks cumulative lend volume for the $500 sandbox lending quest", () => {
    const task = getTask("supply-5k-lend")
    const events = [
      {
        id: "lend-1",
        wallet,
        product: "lend" as const,
        type: "lend_deposited" as const,
        amountUsd: 200,
        timestamp: now,
      },
      {
        id: "lend-2",
        wallet,
        product: "lend" as const,
        type: "lend_deposited" as const,
        amountUsd: 300,
        timestamp: now + 1,
      },
    ]

    const progress = evaluateTaskProgress({
      task,
      wallet,
      events,
      claims: [],
      now: now + 2,
      firstLoginAt: now,
    })

    expect(progress.progress).toBe(500)
    expect(progress.target).toBe(500)
    expect(progress.status).toBe("claimable")
  })
})
