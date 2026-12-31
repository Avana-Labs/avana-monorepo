import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({
  pathname: "/earn",
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() },
}))

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}))
// The switch warms each mode's session tree; these tests only need the switch itself.
vi.mock("@/app/components/chain-session-tree", () => ({}))
vi.mock("@/app/lib/sandbox-mode/reads", () => ({ warmSandboxEngine: () => undefined }))
vi.mock("@/app/lib/sandbox-mode/sandbox-session-providers", () => ({}))
vi.mock("@/app/lib/sandbox-mode/session-signals", () => ({ hasSavedSandboxSession: () => true }))

import { finishNetworkSwitch, NetworkModeProvider } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import {
  resetOnboardingAfterSwitchForTests,
  useOnboardingAfterSwitch,
  useOnboardingSwitchHold,
  type OnboardingSwitchStatus,
} from "@/app/lib/network-mode/onboarding-after-switch"
import { useSwitchNetworkMode } from "@/app/lib/network-mode/use-switch-network-mode"

function Gate({ status, target }: { status: OnboardingSwitchStatus | null; target: NetworkModeId }) {
  const { switchTo } = useSwitchNetworkMode()
  useOnboardingAfterSwitch(status)
  const hold = useOnboardingSwitchHold()
  return (
    <button type="button" data-hold={hold ? "true" : "false"} onClick={() => switchTo(target)}>
      switch
    </button>
  )
}

function Chrome({
  mode,
  status,
  target = "ethereum-sepolia",
}: {
  mode: NetworkModeId
  status: OnboardingSwitchStatus | null
  target?: NetworkModeId
}) {
  return (
    <NetworkModeProvider mode={mode}>
      <Gate status={status} target={target} />
    </NetworkModeProvider>
  )
}

/** Switch from Sandbox to Ethereum Sepolia and let it land, with the gate reporting `status` there. */
function switchToSepolia(status: OnboardingSwitchStatus | null) {
  const view = render(<Chrome mode="sandbox" status={null} />)
  fireEvent.click(screen.getByRole("button", { name: "switch" }))
  view.rerender(<Chrome mode="ethereum-sepolia" status={status} />)
  act(() => finishNetworkSwitch())
  return view
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  sessionStorage.clear()
  document.cookie = "avana_network_mode=; max-age=0; path=/"
  nav.pathname = "/earn"
  nav.router.push.mockReset()
  nav.router.refresh.mockReset()
  resetOnboardingAfterSwitchForTests()
})

afterEach(() => {
  cleanup()
  act(() => finishNetworkSwitch())
  vi.unstubAllEnvs()
})

// Switching to Sepolia opens the onboarding page for a signed-in wallet that has not entered the testnet; a guest stays on the page.
describe("onboarding after a switch to a chain mode", () => {
  it("keeps a guest on the page, shown, as a page load on Sepolia does", () => {
    const view = render(<Chrome mode="sandbox" status={null} />)
    fireEvent.click(screen.getByRole("button", { name: "switch" }))
    expect(screen.getByRole("button", { name: "switch" })).toHaveAttribute("data-hold", "false")

    view.rerender(<Chrome mode="ethereum-sepolia" status="guest" />)
    act(() => finishNetworkSwitch())
    expect(nav.router.push).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "switch" })).toHaveAttribute("data-hold", "false")
  })

  it("opens /onboarding for a wallet still onboarding once the switch lands, and only once", () => {
    const view = render(<Chrome mode="sandbox" status={null} />)
    fireEvent.click(screen.getByRole("button", { name: "switch" }))
    // Not before the switch has landed.
    expect(nav.router.push).not.toHaveBeenCalled()

    view.rerender(<Chrome mode="ethereum-sepolia" status="blocked" />)
    act(() => finishNetworkSwitch())
    expect(nav.router.push).toHaveBeenCalledTimes(1)
    expect(nav.router.push).toHaveBeenCalledWith("/onboarding")

    view.rerender(<Chrome mode="ethereum-sepolia" status="blocked" />)
    expect(nav.router.push).toHaveBeenCalledTimes(1)
  })

  it("waits for a signed-in wallet's verdict and opens onboarding when it is still onboarding", () => {
    const view = switchToSepolia("unknown")
    expect(nav.router.push).not.toHaveBeenCalled()

    view.rerender(<Chrome mode="ethereum-sepolia" status="blocked" />)
    expect(nav.router.push).toHaveBeenCalledTimes(1)
    expect(nav.router.push).toHaveBeenCalledWith("/onboarding")
  })

  it("keeps the page for a wallet that already entered the testnet", () => {
    const view = switchToSepolia("unknown")
    view.rerender(<Chrome mode="ethereum-sepolia" status="done" />)
    expect(nav.router.push).not.toHaveBeenCalled()
    // The request is spent: a later verdict change opens nothing.
    view.rerender(<Chrome mode="ethereum-sepolia" status="blocked" />)
    expect(nav.router.push).not.toHaveBeenCalled()
  })

  it("goes back to the page it was leaving when Sandbox is pressed before onboarding opens", () => {
    const view = switchToSepolia("blocked")
    expect(nav.router.push.mock.calls).toEqual([["/onboarding"]])
    view.rerender(<Chrome mode="ethereum-sepolia" status="blocked" target="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: "switch" }))
    expect(nav.router.push.mock.calls).toEqual([["/onboarding"], ["/earn"]])
    expect(screen.getByRole("button", { name: "switch" })).toHaveAttribute("data-hold", "false")
  })

  it("opens nothing on a page load on Sepolia, without a switch", () => {
    render(<Chrome mode="ethereum-sepolia" status="guest" />)
    expect(nav.router.push).not.toHaveBeenCalled()
  })
})
