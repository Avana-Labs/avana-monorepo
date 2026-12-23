import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => null }))

import { sandboxStakeCooldown, stakeInCooldown } from "../stake-read"

describe("stakeInCooldown", () => {
  it("counts a cooldown until its unstake window closes, and not after", () => {
    expect(stakeInCooldown({ inCooldown: true, windowEndsAt: 2_000 }, 1_000)).toBe(true)
    expect(stakeInCooldown({ inCooldown: true, windowEndsAt: 2_000 }, 2_000)).toBe(true)
    expect(stakeInCooldown({ inCooldown: true, windowEndsAt: 2_000 }, 2_001)).toBe(false)
    expect(stakeInCooldown({ inCooldown: false }, 1_000)).toBe(false)
  })
})

describe("sandboxStakeCooldown", () => {
  it("reads the earliest tranche whose window is open; none open is no cooldown", () => {
    const tranches = [
      { endsAt: 5_000, windowEndsAt: 6_000, amountUsd: 10 },
      { endsAt: 3_000, windowEndsAt: 4_000, amountUsd: 10 },
      { endsAt: 1_000, windowEndsAt: 2_000, amountUsd: 10 },
    ]
    expect(sandboxStakeCooldown(tranches, 2_500)).toEqual({ inCooldown: true, cooldownEndsAt: 3_000, windowEndsAt: 4_000 })
    expect(sandboxStakeCooldown(tranches, 7_000)).toEqual({ inCooldown: false })
    expect(sandboxStakeCooldown(undefined, 0)).toEqual({ inCooldown: false })
  })
})
