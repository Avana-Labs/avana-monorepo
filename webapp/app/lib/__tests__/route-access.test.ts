import { afterEach, describe, expect, it, vi } from "vitest"

const rollout = vi.hoisted(() => ({ enabled: false }))
vi.mock("@/app/lib/network-mode/modes", () => ({ isNetworkModeRolloutEnabled: () => rollout.enabled }))

import { onboardingPath, requiresOnboarding } from "@/app/lib/route-access"

afterEach(() => {
  rollout.enabled = false
})

describe("requiresOnboarding", () => {
  // /dashboard is the Portfolio's old address, rewritten to /portfolio: the page keeps that pathname.
  it.each(["/portfolio", "/portfolio/borrow", "/dashboard"])("locks %s behind onboarding", (pathname) => {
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
    "/actions/borrow/borrow",
    "/swap",
    "/support-center",
    "/onboarding",
    "/portfolio-2",
  ])("leaves %s open", (pathname) => {
    expect(requiresOnboarding(pathname)).toBe(false)
  })

  it("matches whole path segments only", () => {
    expect(requiresOnboarding("/portfolios")).toBe(false)
    expect(requiresOnboarding("/dashboards")).toBe(false)
  })

  it("opens every route, and sends onboarding to its own page, once network modes are on", () => {
    expect(onboardingPath()).toBe("/portfolio")
    rollout.enabled = true
    expect(requiresOnboarding("/portfolio")).toBe(false)
    expect(onboardingPath()).toBe("/onboarding")
  })
})
