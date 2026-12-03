import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() },
}))
const wallet = vi.hoisted(() => ({ token: null as { wallet: string } | null }))
const getStarted = vi.hoisted(() => vi.fn())
const markGetStartedIntent = vi.hoisted(() => vi.fn())

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => "/lend",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => getStarted, markGetStartedIntent }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => wallet.token }))

import { NetworkNoticeSlot } from "../network-notice"
import { finishNetworkSwitch, NetworkModeProvider, networkSwitchState } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { resetTryTestnetForTests, testnetInviteMode } from "@/app/lib/network-mode/try-testnet"

function Chrome({ mode }: { mode: NetworkModeId }) {
  return (
    <NetworkModeProvider mode={mode}>
      <NetworkNoticeSlot />
    </NetworkModeProvider>
  )
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
  // A build deployed on Ethereum Sepolia; the local-chain case below changes it.
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  sessionStorage.clear()
  localStorage.clear()
  document.cookie = "avana_network_mode=; max-age=0; path=/"
  wallet.token = null
  getStarted.mockReset()
  markGetStartedIntent.mockReset()
  nav.router.refresh.mockReset()
  nav.router.push.mockReset()
  resetTryTestnetForTests()
})

afterEach(() => {
  cleanup()
  act(() => finishNetworkSwitch())
  vi.unstubAllEnvs()
})

// Visitors switch to the real testnet themselves, from the Sandbox notice: nothing prompts them on a timer (Josue,
// 2 Dec 2026, which removed the 90-second invitation).
describe("Sandbox notice: try the real testnet", () => {
  it("offers Sepolia from the Sandbox notice, switches to Ethereum Sepolia and opens connect once it lands", () => {
    const view = render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Sepolia/ }))

    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia", from: "sandbox" })
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(getStarted).not.toHaveBeenCalled()

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(getStarted).toHaveBeenCalledTimes(1)
    // Connect opens once, not on every later render.
    view.rerender(<Chrome mode="ethereum-sepolia" />)
    expect(getStarted).toHaveBeenCalledTimes(1)
    // The Sepolia build's /onboarding opens the same network.
    expect(testnetInviteMode()).toBe("ethereum-sepolia")
  })

  it("switches a wallet already signed in without opening connect; the gate opens onboarding if needed", () => {
    wallet.token = { wallet: "0xabc0000000000000000000000000000000000001" }
    const view = render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Sepolia/ }))
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia" })
    expect(markGetStartedIntent).toHaveBeenCalledTimes(1)

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(getStarted).not.toHaveBeenCalled()
  })

  // M14: the notice points at Ethereum Sepolia in a build without the Sepolia deployment too. There the tab shows the
  // coming-soon panel of a mode with no deployment data (NS2), so no wallet connect opens over it; a developer build
  // on the local chain keeps Anvil for /onboarding.
  it("points at Ethereum Sepolia in a build deployed on the local chain, which keeps Anvil for /onboarding", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    const view = render(<Chrome mode="sandbox" />)
    expect(screen.getByTestId("network-notice-try-testnet")).toHaveTextContent("Try the real testnet on Sepolia")
    fireEvent.click(screen.getByTestId("network-notice-try-testnet"))
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia", from: "sandbox" })

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(screen.getByRole("status")).toHaveTextContent("You're on Ethereum Sepolia. Testnet tokens have no real value.")
    expect(getStarted).not.toHaveBeenCalled()
    expect(testnetInviteMode()).toBe("anvil")
  })

  it("is not offered on a chain network", () => {
    render(<Chrome mode="ethereum-sepolia" />)
    expect(screen.getByTestId("network-notice")).toBeInTheDocument()
    expect(screen.queryByTestId("network-notice-try-testnet")).toBeNull()
  })
})
