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
import { resetTryTestnetForTests } from "@/app/lib/network-mode/try-testnet"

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
  // A build deployed on Ethereum Sepolia; the R7 cases below change it.
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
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
  it("offers Ethereum Sepolia from the Sandbox notice, switches there and opens connect once it lands", () => {
    const view = render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Ethereum Sepolia/ }))

    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia", from: "sandbox" })
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(getStarted).not.toHaveBeenCalled()

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(getStarted).toHaveBeenCalledTimes(1)
    // Connect opens once, not on every later render.
    view.rerender(<Chrome mode="ethereum-sepolia" />)
    expect(getStarted).toHaveBeenCalledTimes(1)
  })

  it("switches a wallet already signed in without opening connect; the gate opens onboarding if needed", () => {
    wallet.token = { wallet: "0xabc0000000000000000000000000000000000001" }
    const view = render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Ethereum Sepolia/ }))
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia" })
    expect(markGetStartedIntent).toHaveBeenCalledTimes(1)

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(getStarted).not.toHaveBeenCalled()
  })

  // R7: the notice never sends a tab to a chain mode this build does not deploy.
  it("offers and opens Anvil in a build deployed on the local chain, never an undeployed Ethereum Sepolia", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Anvil/ }))
    expect(networkSwitchState()).toMatchObject({ target: "anvil", from: "sandbox" })
  })

  it("is not offered when the build deploys no chain mode", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    render(<Chrome mode="sandbox" />)
    expect(screen.getByTestId("network-notice")).toBeInTheDocument()
    expect(screen.queryByTestId("network-notice-try-testnet")).toBeNull()
  })

  it("is not offered on a chain network", () => {
    render(<Chrome mode="ethereum-sepolia" />)
    expect(screen.getByTestId("network-notice")).toBeInTheDocument()
    expect(screen.queryByTestId("network-notice-try-testnet")).toBeNull()
  })
})
