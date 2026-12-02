import { afterEach, describe, expect, it, vi } from "vitest"

const rollout = vi.hoisted(() => ({ enabled: false }))
vi.mock("@/app/lib/network-mode/modes", () => ({ isNetworkModeRolloutEnabled: () => rollout.enabled }))

import { onboardingPath, requiresOnboarding } from "@/app/lib/route-access"

afterEach(() => {
  rollout.enabled = false
})

describe("requiresOnboarding", () => {
  it.each(["/dashboard", "/dashboard/borrow"])("locks %s behind onboarding", (pathname) => {
    expect(requiresOnboarding(pathname)).toBe(true)
  })

  it.each([
    "/",
    "/ask",
    "/borrow",
    "/borrow/markets/ethereum-usdc-usdt",
    "/lend",
    "/lend/markets/ethereum-usdc",
    "/loop",
    "/umbrella",
    "/rewards",
    "/audits",
    "/actions/borrow/borrow",
    "/swap",
    "/support-center",
    "/onboarding",
  ])("leaves %s open", (pathname) => {
    expect(requiresOnboarding(pathname)).toBe(false)
  })

  it("matches whole path segments only", () => {
    expect(requiresOnboarding("/dashboards")).toBe(false)
  })

  it("opens every route, and sends onboarding to its own page, once network modes are on", () => {
    expect(onboardingPath()).toBe("/dashboard")
    rollout.enabled = true
    expect(requiresOnboarding("/dashboard")).toBe(false)
    expect(onboardingPath()).toBe("/onboarding")
  })
})
