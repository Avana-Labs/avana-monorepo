import { describe, expect, it } from "vitest"
import type { UmbrellaEntry } from "@/app/lib/umbrella/session"
import { entryOf } from "@/app/lib/sandbox-mode/umbrella-provider"
import { cooldownPlan, cooldownStatus, cooldownView, withdrawableAssets } from "../cooldown"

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
      actionLabel: "Unstake in 3d 1h",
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
  it("lets the Sandbox cool any stake not already cooling, and blocks once all of it is", () => {
    const staked = { ...position(end - DAY, 2_495n * TOKEN), shares: 6_000n * TOKEN, staked: 6_000n * TOKEN }
    expect(cooldownPlan({ ...staked, coolableAssets: 3_505n * TOKEN })).toMatchObject({
      partial: true,
      limit: 3_505n * TOKEN,
      cooling: 2_495n * TOKEN,
      canStart: true,
    })
    expect(cooldownPlan({ ...staked, coolableAssets: 0n })).toMatchObject({ partial: true, limit: 0n, canStart: false })
  })

  it("keeps the chain's cooldown at the full balance, once the last window has closed", () => {
    const staked = { ...position(end - DAY), shares: 100n, staked: 100n }
    expect(cooldownPlan(staked)).toMatchObject({ partial: false, limit: 100n, cooling: 50n, canStart: false })
    expect(cooldownPlan({ ...staked, chainTime: end + 3n * DAY })).toMatchObject({ canStart: true })
  })

  it("reads the Sandbox's coolable stake from its tranches, freeing an expired one", () => {
    const now = 1_000_000_000_000
    const tranche = (amountUsd: number, windowEndsAt: number) => ({ amountUsd, endsAt: windowEndsAt - 1, windowEndsAt })
    const session = {
      markets: { gho: { symbol: "GHO", priceUsd: 1, totalStakedUsd: 0, targetCoverageUsd: 0, deficitOffsetUsd: 0, currentDeficitUsd: 0, apy: 0 } },
      positions: { gho: { amount: 6_000, cooldownAmount: 2_495, tranches: [tranche(2_495, now + 1_000), tranche(500, now - 1_000)] } },
      walletBalances: {},
    }
    const entry = entryOf(session, "gho", 0, BigInt(now / 1000))
    expect((entry.position as unknown as { coolableAssets: bigint }).coolableAssets).toBe(3_505n * TOKEN)
  })
})
