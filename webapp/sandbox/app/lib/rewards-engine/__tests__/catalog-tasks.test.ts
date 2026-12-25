import { describe, expect, it } from "vitest"
import {
  buildDefaultRewardsCatalog,
  evaluateTaskProgress,
  type RewardsEngineState,
} from "@sandbox/app/lib/rewards-engine"
import { SandboxRewardsActionAdapter, buildDefaultRewardsSessionState } from "@sandbox/app/lib/rewards-system"
const now = Date.UTC(2026, 5, 19)
const wallet = "wallet-catalog"

function evaluateTask(taskId: string, state: RewardsEngineState, firstLoginAt: number, evaluationNow: number) {
  const task = buildDefaultRewardsCatalog(now).find((entry) => entry.id === taskId)
  if (!task) throw new Error(`missing ${taskId}`)
  return evaluateTaskProgress({
    task,
    wallet,
    events: state.events,
    claims: state.claims,
    now: evaluationNow,
    firstLoginAt,
  })
}

describe("full rewards catalog", () => {

  it("completes interactive sandbox flows through the action adapter", async () => {
    let state = buildDefaultRewardsSessionState()
    state.firstLoginAt = now
    const adapter = new SandboxRewardsActionAdapter({
      readState: () => state,
      writeState: (next) => {
        state = typeof next === "function" ? next(state) : next
      },
      now: () => now,
    })

    await adapter.initializeRewardsForWallet(wallet)
    await adapter.completeEducation(wallet)
    await adapter.favoriteMarket(wallet, "gho")
    await adapter.recordSimulation(wallet, "borrow")
    await adapter.recordSandboxTour(wallet, "use-curve-position")
    await adapter.recordSandboxTour(wallet, "use-uniswap-v4-position")
    // Generic extra tours: the adapter records a fresh market-tour id for any taskId
    // that isn't the curve/uniswap quest, exercising that branch without a catalog quest.
    await adapter.recordSandboxTour(wallet, "extra-market-tour")
    await adapter.recordSandboxTour(wallet, "extra-market-tour")
    await adapter.recordSandboxTour(wallet, "extra-market-tour")
    await adapter.recordDailyCheckin(wallet)
    await adapter.recordReferralLinkCopied(wallet)
    await adapter.runReferralSandboxStep(wallet, "invite")
    await adapter.runReferralSandboxStep(wallet, "activate")
    await adapter.runReferralSandboxStep(wallet, "fund")

    expect(evaluateTask("review-risk-basics", state, now, now).status).toBe("claimable")
    expect(evaluateTask("favorite-market", state, now, now).status).toBe("claimable")
    expect(evaluateTask("run-first-simulation", state, now, now).status).toBe("claimable")
    expect(evaluateTask("use-curve-position", state, now, now).status).toBe("claimable")
    expect(evaluateTask("share-referral-link", state, now, now).status).toBe("claimable")
    expect(evaluateTask("invite-first-wallet", state, now, now).status).toBe("claimable")
  })
})
