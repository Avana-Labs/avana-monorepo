import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  hasClient: true,
  sandbox: false,
  session: null as { wallet: string } | null,
  mutation: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ points: 1000, bps: 2, endsAt: 99 })),
}))

vi.mock("@/app/lib/convex/has-convex-client", () => ({
  get hasConvexClient() {
    return state.hasClient
  },
}))
vi.mock("@/app/lib/siwe/auth-store", () => ({ getSiweSession: () => state.session }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => ({ mutation: state.mutation }) }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  isSandboxPage: () => state.sandbox,
}))

import { maxRedeemSteps, redeemPoints } from "@/app/lib/rewards/redeem-points"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"

const RULES = { pointsPerStep: 1000, bpsPerStep: 2, days: 30, maxBps: 4 }
const WALLET = "0x00000000000000000000000000000000000000aa"

beforeEach(() => {
  state.hasClient = true
  state.sandbox = false
  state.session = { wallet: WALLET }
  state.mutation.mockReset()
  state.mutation.mockResolvedValue({ points: 1000, bps: 2, endsAt: 99 })
})

describe("how many steps can be redeemed", () => {
  it("is the points' worth, within the cap on the discount held", () => {
    expect(maxRedeemSteps(999, 0, RULES)).toBe(0)
    expect(maxRedeemSteps(1000, 0, RULES)).toBe(1)
    expect(maxRedeemSteps(9000, 0, RULES)).toBe(2)
    expect(maxRedeemSteps(9000, 2, RULES)).toBe(1)
    expect(maxRedeemSteps(9000, 4, RULES)).toBe(0)
    expect(maxRedeemSteps(9000, 5, RULES)).toBe(0)
    expect(maxRedeemSteps(2500, 0, { ...RULES, pointsPerStep: 500, bpsPerStep: 1, maxBps: 3 })).toBe(3)
  })

  it("counts blocks of 100 points for 0.2 bps up to the 2 bps cap, whatever is held", () => {
    const blocks = { pointsPerStep: 100, bpsPerStep: 0.2, days: 30, maxBps: 2 }
    expect([99, 100, 950, 5000].map((points) => maxRedeemSteps(points, 0, blocks))).toEqual([0, 1, 9, 10])
    expect([0.2, 0.6, 1.4, 1.8, 2].map((held) => maxRedeemSteps(5000, held, blocks))).toEqual([9, 7, 3, 1, 0])
  })
})

describe("redeeming", () => {
  it("sends the steps for the session wallet and returns what was redeemed", async () => {
    expect(await redeemPoints(1)).toEqual({ ok: true, points: 1000, bps: 2, endsAt: 99 })
    expect(state.mutation.mock.calls[0]![1]).toEqual({ wallet: WALLET, steps: 1 })
  })

  it("reports not ok without a session or a deployment, and on a refusal", async () => {
    state.session = null
    expect(await redeemPoints(1)).toEqual({ ok: false })
    state.session = { wallet: WALLET }
    state.hasClient = false
    expect(await redeemPoints(1)).toEqual({ ok: false })
    state.hasClient = true
    state.mutation.mockRejectedValue(new Error("REDEMPTION_CAP"))
    expect(await redeemPoints(1)).toEqual({ ok: false })
    expect(state.mutation).toHaveBeenCalledTimes(1)
  })

  it("redeems for the Sandbox wallet on a Sandbox page, with no sign-in and no deployment", async () => {
    state.sandbox = true
    state.session = null
    state.hasClient = false
    expect(await redeemPoints(1)).toEqual({ ok: true, points: 1000, bps: 2, endsAt: 99 })
    expect(state.mutation.mock.calls[0]![1]).toEqual({ wallet: SANDBOX_WALLET_ADDRESS, steps: 1 })
  })
})
