import { act, cleanup, render, renderHook, screen, within } from "@testing-library/react"
import { useEffect, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({
  pathname: "/borrow",
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() },
}))
const engine = vi.hoisted(() => ({ ready: Promise.resolve() as Promise<unknown> }))
const mounts = vi.hoisted(() => ({ header: 0, page: 0 }))

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/header", async () => {
  const { useEffect } = await import("react")
  return {
    Header: () => {
      useEffect(() => {
        mounts.header += 1
      }, [])
      return <header data-testid="site-header" />
    },
  }
})
vi.mock("@/app/components/wrong-network-banner", () => ({ WrongNetworkBanner: () => null }))
vi.mock("@/app/lib/sandbox-mode/reads", () => ({
  getSandboxEngine: () => engine.ready,
  warmSandboxEngine: vi.fn(),
}))
// The bell's digest (CriticalMomentBanner, loaded lazily) reads the Sandbox client: none here, so it reads nothing.
vi.mock("@/app/lib/sandbox-mode/convex-client", () => ({ resetSandboxConvexClient: vi.fn(), getSandboxConvexClient: () => null }))
// A switch to Sandbox loads the session providers ahead; the real module brings the Sandbox's engines.
vi.mock("@/app/lib/sandbox-mode/sandbox-session-providers", () => ({
  SandboxSessionProviders: ({ children }: { children: ReactNode }) => children,
}))
// A switch to a chain mode loads the chain session tree ahead; the real module brings viem and the chain readers.
vi.mock("@/app/components/chain-session-tree", () => ({
  ChainSessionProviders: ({ children }: { children: ReactNode }) => children,
}))

import { ConditionalSiteChrome } from "@/app/components/conditional-site-chrome"
import { NetworkSwitchStatus } from "@/app/components/network-mode/network-switch-status"
import {
  beginNetworkSwitch,
  finishNetworkSwitch,
  networkSwitchState,
  NetworkModeProvider,
} from "../client"
import { NETWORK_MODE_STORAGE_KEY, type NetworkModeId } from "../modes"
import { useSwitchNetworkMode } from "../use-switch-network-mode"

function cookieMode() {
  return document.cookie.match(/(?:^|; )avana_network_mode=([^;]*)/)?.[1] ?? null
}

function Page() {
  useEffect(() => {
    mounts.page += 1
  }, [])
  return <main data-testid="page" />
}

function App({ mode, children }: { mode: NetworkModeId; children?: ReactNode }) {
  return (
    <NetworkModeProvider mode={mode}>
      <ConditionalSiteChrome>
        <Page />
      </ConditionalSiteChrome>
      <NetworkSwitchStatus />
      {children}
    </NetworkModeProvider>
  )
}

describe("in-place network switch", () => {
  const assign = vi.fn()

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    // A Sepolia build with its deployment data, so its pages render (NS2).
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
    sessionStorage.clear()
    document.cookie = "avana_network_mode=; max-age=0; path=/"
    document.documentElement.setAttribute("data-network-mode", "ethereum-sepolia")
    nav.pathname = "/borrow"
    nav.router.push.mockReset()
    nav.router.refresh.mockReset()
    nav.router.prefetch.mockReset()
    engine.ready = Promise.resolve()
    mounts.header = 0
    mounts.page = 0
    assign.mockReset()
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign } })
  })

  afterEach(() => {
    cleanup()
    act(() => finishNetworkSwitch())
    vi.unstubAllEnvs()
  })

  it("saves the mode to the tab and the cookie and refreshes the server render without leaving the page", () => {
    const { result } = renderHook(() => useSwitchNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="sandbox">{children}</NetworkModeProvider>,
    })
    act(() => result.current.switchTo("ethereum-sepolia"))

    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(cookieMode()).toBe("ethereum-sepolia")
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia", from: "sandbox", phase: "loading" })
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(nav.router.push).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it("opens the product's list with a client navigation from a market of one deployment", () => {
    nav.pathname = "/borrow/sandbox/collateral/raydium-concentrated/sol-usdc"
    const { result } = renderHook(() => useSwitchNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="sandbox">{children}</NetworkModeProvider>,
    })
    act(() => result.current.switchTo("ethereum-sepolia"))

    expect(nav.router.push).toHaveBeenCalledWith("/borrow")
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(assign).not.toHaveBeenCalled()
  })

  it("lands a first Sandbox visit once the engine has funded the portfolio", async () => {
    let funded: () => void = () => undefined
    engine.ready = new Promise<void>((resolve) => {
      funded = resolve
    })
    const view = render(<App mode="ethereum-sepolia" />)
    act(() => {
      beginNetworkSwitch("sandbox", "ethereum-sepolia", { funding: true })
    })
    expect(screen.getByTestId("network-switch-status").textContent).toContain("Funding your Sandbox…")

    view.rerender(<App mode="sandbox" />)
    expect(networkSwitchState()).not.toBeNull()

    await act(async () => {
      funded()
      await engine.ready
    })
    expect(networkSwitchState()).toBeNull()
    expect(within(screen.getByTestId("network-notice")).getByRole("status").textContent).toBe(
      "You're in Sandbox. All activity is simulated.",
    )
  })
})
