import { afterEach, describe, expect, it, vi } from "vitest"

const rollout = vi.hoisted(() => ({ enabled: false }))
vi.mock("@/app/lib/network-mode/modes", () => ({ isNetworkModeRolloutEnabled: () => rollout.enabled }))

import { onboardingPath, requiresOnboarding, requiresWallet } from "@/app/lib/route-access"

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
    "/borrow/collateral/ethereum-usdc-usdt",
    "/earn",
    "/earn/assets/ethereum-usdc",
    "/loop",
    "/umbrella",
    "/rewards",
    "/actions/borrow",
    "/actions/swap",
    "/support-center",
    "/onboarding",
    "/portfolios",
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

// Portfolio and Umbrella have nothing to show without a wallet; every market page stays open.
describe("requiresWallet", () => {
  it.each(["/portfolio", "/dashboard", "/umbrella"])("needs a wallet on %s", (pathname) => {
    expect(requiresWallet(pathname)).toBe(true)
  })

  // No page lives under either: a made-up address reaches "Page not found", not the wallet card.
  it.each(["/portfolio/extra", "/umbrella/extra", "/dashboard/extra"])("leaves the made-up %s to not-found", (pathname) => {
    expect(requiresWallet(pathname)).toBe(false)
  })

  it.each(["/", "/earn", "/borrow", "/borrow/collateral/usdc-weth", "/loop", "/rewards", "/ask", "/portfolios", "/umbrella-2"])(
    "leaves %s open to a guest",
    (pathname) => {
      expect(requiresWallet(pathname)).toBe(false)
    },
  )

  it("keeps its answer once network modes are on", () => {
    rollout.enabled = true
    expect(requiresWallet("/portfolio")).toBe(true)
    expect(requiresWallet("/earn")).toBe(false)
  })
})
