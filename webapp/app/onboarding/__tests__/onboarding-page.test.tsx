import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Switch = { target: string; phase: "loading" | "slow" | "failed" } | null

const state = vi.hoisted(() => ({
  mode: "sandbox" as string | null,
  switching: null as { target: string; phase: "loading" | "slow" | "failed" } | null,
  available: true,
  token: null as { wallet: string } | null,
  convex: true,
  gate: undefined as { onboardingStep: string; economy: object | null } | undefined,
}))
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }))
const switchTo = vi.hoisted(() => vi.fn())

// The tab's personal reads (tab-state.ts) through the mocked reads below.
vi.mock("@/app/lib/convex/tab-state", async () => ({ useTabRead: (await import("convex/react")).useQuery, tabPartOf: () => null }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/onboarding" }))
vi.mock("next/dynamic", () => ({
  default: () => (props: { wallet: string }) => <div data-testid="connected-onboarding" data-wallet={props.wallet} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s, language: "en" }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useLiveSiweToken: () => state.token }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({
  get hasConvexClient() {
    return state.convex
  },
}))
vi.mock("@/app/lib/network-mode/client", () => ({
  useNetworkMode: () => state.mode,
  useNetworkSwitch: () => state.switching,
  networkSwitchState: () => state.switching,
}))
// The deployed chain mode the page switches to: Ethereum Sepolia in the Sepolia build (R7: never an undeployed mode).
vi.mock("@/app/lib/network-mode/try-testnet", () => ({
  testnetInviteMode: () => (state.available ? "ethereum-sepolia" : null),
}))
vi.mock("@/app/lib/network-mode/use-switch-network-mode", () => ({
  useSwitchNetworkMode: () => ({ switchTo, retry: vi.fn() }),
}))
vi.mock("@/app/components/onboarding/guest-onboarding-flow", () => ({
  GuestOnboardingFlow: () => <div data-testid="guest-onboarding" />,
}))
vi.mock("convex/react", () => ({ useQuery: () => state.gate }))
vi.mock("@/convex/_generated/api", () => ({ api: { onboarding: { getOnboardingGateState: {} } } }))
vi.mock("@/app/components/onboarding/onboarding-flow", () => ({
  OnboardingFlow: ({ state: gate }: { state: { onboardingStep: string } }) => (
    <div data-testid="onboarding-flow" data-step={gate.onboardingStep} />
  ),
}))

import { OnboardingPageClient } from "../onboarding-page-client"
import { OnboardingPageConnected } from "../onboarding-page-connected"

beforeEach(() => {
  state.mode = "sandbox"
  state.switching = null
  state.available = true
  state.token = null
  state.convex = true
  state.gate = undefined
  // The real switch starts at once: the store holds it before the page renders again.
  switchTo.mockImplementation((target: string) => {
    state.switching = { target, phase: "loading" } satisfies Switch
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("/onboarding opened in Sandbox", () => {
  it("switches the tab in place to the chain mode this build deploys, and shows no welcome under Sandbox", () => {
    const view = render(<OnboardingPageClient />)
    expect(switchTo).toHaveBeenCalledTimes(1)
    expect(switchTo).toHaveBeenCalledWith("ethereum-sepolia")
    expect(screen.getByTestId("testnet-welcome-skeleton")).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Welcome to the testnet" })).toBeNull()
    expect(screen.queryByTestId("guest-onboarding")).toBeNull()

    // While the switch is on its way the page waits for it, once.
    view.rerender(<OnboardingPageClient />)
    expect(switchTo).toHaveBeenCalledTimes(1)
    expect(router.replace).not.toHaveBeenCalled()
  })

  it("goes home when this build deploys no chain mode", () => {
    state.available = false
    render(<OnboardingPageClient />)
    expect(switchTo).not.toHaveBeenCalled()
    expect(router.replace).toHaveBeenCalledWith("/")
  })

  it("goes home when the visitor switches back to Sandbox", () => {
    const view = render(<OnboardingPageClient />)
    state.switching = { target: "sandbox", phase: "loading" }
    view.rerender(<OnboardingPageClient />)
    expect(router.replace).toHaveBeenCalledWith("/")
    expect(switchTo).toHaveBeenCalledTimes(1)
  })

  it("goes home when the switch was dismissed and the tab stayed in Sandbox", () => {
    const view = render(<OnboardingPageClient />)
    view.rerender(<OnboardingPageClient />)
    expect(router.replace).not.toHaveBeenCalled()
    state.switching = null
    view.rerender(<OnboardingPageClient />)
    expect(router.replace).toHaveBeenCalledWith("/")
    expect(switchTo).toHaveBeenCalledTimes(1)
  })
})

describe("/onboarding on the testnet", () => {
  it("shows a guest the welcome card and a signed-in wallet its own, without switching", () => {
    state.mode = "ethereum-sepolia"
    const view = render(<OnboardingPageClient />)
    expect(screen.getByTestId("guest-onboarding")).toBeInTheDocument()
    state.token = { wallet: "0xabc" }
    view.rerender(<OnboardingPageClient />)
    expect(screen.getByTestId("connected-onboarding")).toHaveAttribute("data-wallet", "0xabc")
    expect(switchTo).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })
})

describe("a signed-in wallet on /onboarding", () => {
  it("shows the card's outline while the wallet's state loads", () => {
    render(<OnboardingPageConnected wallet="0xabc" />)
    expect(screen.getByTestId("testnet-welcome-skeleton")).toBeInTheDocument()
  })

  it("sends a wallet that had already entered to its Portfolio, without showing the card", () => {
    state.gate = { onboardingStep: "done", economy: {} }
    render(<OnboardingPageConnected wallet="0xabc" />)
    expect(router.replace).toHaveBeenCalledWith("/portfolio")
    expect(screen.queryByTestId("onboarding-flow")).toBeNull()
  })

  it("keeps the card while a wallet that enters on this visit gets its funds", () => {
    state.gate = { onboardingStep: "wallet", economy: {} }
    const view = render(<OnboardingPageConnected wallet="0xabc" />)
    expect(screen.getByTestId("onboarding-flow")).toHaveAttribute("data-step", "wallet")

    // services/convex leaves the wallet counter out once the step is "done" (getOnboardingGateState).
    state.gate = { onboardingStep: "done", economy: null }
    view.rerender(<OnboardingPageConnected wallet="0xabc" />)
    expect(screen.getByTestId("onboarding-flow")).toHaveAttribute("data-step", "done")
    expect(screen.queryByTestId("testnet-welcome-skeleton")).toBeNull()
    expect(router.replace).not.toHaveBeenCalled()
  })

  it("goes to the Portfolio when another wallet that had already entered signs in on the card", () => {
    state.gate = { onboardingStep: "wallet", economy: {} }
    const view = render(<OnboardingPageConnected wallet="0xabc" />)
    expect(screen.getByTestId("onboarding-flow")).toBeInTheDocument()

    state.gate = { onboardingStep: "done", economy: null }
    view.rerender(<OnboardingPageConnected wallet="0xdef" />)
    expect(router.replace).toHaveBeenCalledWith("/portfolio")
    expect(screen.queryByTestId("onboarding-flow")).toBeNull()
  })
})
