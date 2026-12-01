import { describe, expect, it } from "vitest"
import type { UmbrellaEntry } from "@/app/lib/umbrella/session"
import { cooldownStatus, cooldownView } from "../cooldown"

type Position = NonNullable<UmbrellaEntry["position"]>

const DAY = 86_400n
const market = { cooldown: 20n * DAY, window: 2n * DAY }
const end = 1_000n * DAY
const t = (key: string) => key

function position(chainTime: bigint, cooldownAssets = 50n): Position {
  return {
    cooldownAssets,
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

describe("cooldownView", () => {
  it("shows the configured durations and offers a cooldown before one starts", () => {
    expect(cooldownView(t, market)).toMatchObject({
      status: "idle",
      label: "Not started",
      cooldown: "20d 0h",
      window: "2d 0h",
      action: "cooldown",
      actionLabel: "Start cooldown",
    })
  })

  it("counts down the cooldown and keeps unstaking unavailable", () => {
    expect(cooldownView(t, market, position(end - 3n * DAY - 3_600n))).toMatchObject({
      status: "cooling",
      label: "In cooldown",
      cooldown: "3d 1h",
      window: "2d 0h",
      actionLabel: "Unstake",
    })
  })

  it("counts down the open unstake window", () => {
    expect(cooldownView(t, market, position(end + DAY))).toMatchObject({
      status: "ready",
      label: "Withdrawal ready",
      cooldown: "Ready",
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
