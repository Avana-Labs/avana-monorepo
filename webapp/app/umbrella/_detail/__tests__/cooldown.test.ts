import { describe, expect, it } from "vitest"
import type { UmbrellaEntry } from "@/app/lib/umbrella/session"
import { entryOf } from "@/app/lib/sandbox-mode/umbrella-entry"
import { cooldownPlan, cooldownStatus, cooldownStartedPreview, cooldownView, withdrawableAssets } from "../cooldown"

type Position = NonNullable<UmbrellaEntry["position"]>

const DAY = 86_400n
const market = { cooldown: 20n * DAY, window: 2n * DAY }
const end = 1_000n * DAY
const t = (key: string) => key

function position(chainTime: bigint, cooldownAssets = 50n, maxWithdraw = cooldownAssets): Position {
  return {
    cooldownAssets,
    maxWithdraw,
    chainTime,
    cooldown: { amount: cooldownAssets, endOfCooldown: Number(end), withdrawalWindow: Number(2n * DAY) },
  } as Position
}

describe("cooldownStatus", () => {
  it("follows the chain clock through the cooldown and the unstake window", () => {
    expect(cooldownStatus(undefined)).toBe("idle")
    expect(cooldownStatus(position(end - 1n, 0n))).toBe("idle")
    expect(cooldownStatus(position(end - 1n))).toBe("cooling")
    expect(cooldownStatus(position(end))).toBe("ready")
    expect(cooldownStatus(position(end + 2n * DAY))).toBe("ready")
    expect(cooldownStatus(position(end + 2n * DAY + 1n))).toBe("expired")
  })
})

describe("withdrawableAssets", () => {
  it("counts only stake inside an open unstake window", () => {
    expect(withdrawableAssets(undefined)).toBe(0n)
    expect(withdrawableAssets(position(end - 9n * DAY, 50n, 200n))).toBe(0n)
    expect(withdrawableAssets(position(end + DAY, 50n, 200n))).toBe(50n)
    expect(withdrawableAssets(position(end + DAY, 50n, 20n))).toBe(20n)
    expect(withdrawableAssets(position(end + 3n * DAY, 50n, 200n))).toBe(0n)
  })
})

describe("cooldownView", () => {
  it("shows the configured durations and offers a cooldown before one starts", () => {
    expect(cooldownView(t, market)).toMatchObject({
      status: "idle",
      label: "Not started",
      cooldownLabel: "Cooldown period",
      cooldown: "20d 0h",
      windowLabel: "Unstake window",
      window: "2d 0h",
      action: "cooldown",
      actionLabel: "Start cooldown",
    })
  })

  it("counts down the cooldown and keeps unstaking unavailable", () => {
    expect(cooldownView(t, market, position(end - 3n * DAY - 3_600n))).toMatchObject({
      status: "cooling",
      label: "In cooldown",
      cooldownLabel: "Cooldown ends in",
      cooldown: "3d 1h",
      windowLabel: "Unstake window",
      window: "2d 0h",
      actionLabel: "Unstake",
    })
  })

  it("counts down the open unstake window", () => {
    expect(cooldownView(t, market, position(end + DAY))).toMatchObject({
      status: "ready",
      label: "Ready to unstake",
      cooldown: "Ready",
      windowLabel: "Window closes in",
      window: "1d 0h",
      action: "unstake",
      actionLabel: "Unstake",
    })
  })

  it("shows the window as closed and offers a restart once it expires", () => {
    expect(cooldownView(t, market, position(end + 3n * DAY))).toMatchObject({
      status: "expired",
      label: "Cooldown expired",
      cooldown: "Expired",
      window: "Closed",
      action: "cooldown",
      actionLabel: "Restart cooldown",
    })
  })
})

describe("cooldownPlan", () => {
  const TOKEN = 10n ** 18n
  // The stake token's rule (#22): a cooldown covers the whole stake and restarts the timer; stake added during one is
  // not covered. The Sandbox follows it.
  it("covers the whole stake, and shows what the running cooldown covers and what it does not", () => {
    const staked = { ...position(end - DAY, 5n * TOKEN), shares: 5_005n * TOKEN, staked: 5_005n * TOKEN }
    expect(cooldownPlan(staked)).toMatchObject({
      partial: false,
      limit: 5_005n * TOKEN,
      cooling: 5n * TOKEN,
      uncovered: 5_000n * TOKEN,
      canStart: true,
    })
  })

  it("does not restart a cooldown whose unstake window is open, and starts again once it has closed", () => {
    const staked = { ...position(end + DAY), shares: 100n, staked: 100n }
    expect(cooldownPlan(staked)).toMatchObject({ limit: 100n, cooling: 50n, canStart: false })
    expect(cooldownPlan({ ...staked, chainTime: end + 3n * DAY })).toMatchObject({ cooling: 0n, canStart: true })
  })

  it("reads the Sandbox's running cooldown from its latest tranche", () => {
    const now = 1_000_000_000_000
    const tranche = (amountUsd: number, endsAt: number) => ({ amountUsd, endsAt, windowEndsAt: endsAt + 2_000 })
    const session = {
      markets: { gho: { symbol: "GHO", priceUsd: 1, totalStakedUsd: 0, targetCoverageUsd: 0, deficitOffsetUsd: 0, currentDeficitUsd: 0, apy: 0 } },
      positions: { gho: { amount: 6_000, cooldownAmount: 6_000, tranches: [tranche(500, now - 5_000), tranche(6_000, now + 9_000)] } },
      walletBalances: {},
    }
    const entry = entryOf(session, "gho", 0, BigInt(now / 1000))
    expect(entry.position!.cooldown.endOfCooldown).toBe(Math.floor((now + 9_000) / 1000))
    expect(entry.position!.cooldownAssets).toBe(6_000n * TOKEN)
  })
})

describe("cooldownStartedPreview", () => {
  it("states the cooldown a receipt started: running, and until when", () => {
    const review = {
      metrics: [
        { id: "cooldown-status", label: "Cooldown status", value: "Not started" },
        { id: "active-cooldown", label: "Active cooldown", value: "2,500.00 GHO · 9d" },
        { id: "cooled-stake", label: "Cooled stake", value: "5,000.00 GHO" },
        { id: "cooldown", label: "Cooldown period", value: "20d" },
      ],
    }
    expect(cooldownStartedPreview(review, (key) => key, "Jan 13, 2027").metrics).toEqual([
      { id: "cooldown-status", label: "Cooldown status", value: "In cooldown" },
      { id: "cooled-stake", label: "Cooled stake", value: "5,000.00 GHO" },
      { id: "cooldown", label: "Cooldown ends", value: "Jan 13, 2027" },
    ])
  })
})
