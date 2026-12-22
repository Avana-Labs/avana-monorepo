import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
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
import { SANDBOX_FAILURE_EVENT, SANDBOX_SESSION_STORAGE_KEY } from "@/app/lib/sandbox-mode/session-signals"
import {
  beginNetworkSwitch,
  currentNetworkMode,
  finishNetworkSwitch,
  networkSwitchState,
  NetworkModeProvider,
  useDisplayedNetworkMode,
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

  // UX9 (Josue, 5 Dec): the testnet's onboarding waited for the switch to land before it began to load.
  it("fetches the onboarding page alongside a switch to a chain, and not on a switch to Sandbox", () => {
    const { result, rerender } = renderHook(() => useSwitchNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="sandbox">{children}</NetworkModeProvider>,
    })
    act(() => result.current.switchTo("ethereum-sepolia"))
    expect(nav.router.prefetch).toHaveBeenCalledWith("/onboarding")
    act(() => finishNetworkSwitch())
    nav.router.prefetch.mockReset()
    rerender()
    const back = renderHook(() => useSwitchNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="ethereum-sepolia">{children}</NetworkModeProvider>,
    })
    act(() => back.result.current.switchTo("sandbox"))
    expect(nav.router.prefetch).not.toHaveBeenCalled()
  })

  it("opens the product's list with a client navigation from a market of one deployment", () => {
    nav.pathname = "/borrow/collateral/raydium-sol-usdc"
    const { result } = renderHook(() => useSwitchNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="sandbox">{children}</NetworkModeProvider>,
    })
    act(() => result.current.switchTo("ethereum-sepolia"))

    expect(nav.router.push).toHaveBeenCalledWith("/borrow")
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(assign).not.toHaveBeenCalled()
  })

  it("ignores a pick of the mode already on screen", () => {
    const { result } = renderHook(() => useSwitchNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="ethereum-sepolia">{children}</NetworkModeProvider>,
    })
    act(() => result.current.switchTo("ethereum-sepolia"))

    expect(networkSwitchState()).toBeNull()
    expect(nav.router.refresh).not.toHaveBeenCalled()
  })

  it("shows the destination in the header at once", () => {
    const { result } = renderHook(() => useDisplayedNetworkMode(), {
      wrapper: ({ children }) => <NetworkModeProvider mode="ethereum-sepolia">{children}</NetworkModeProvider>,
    })
    expect(result.current).toBe("ethereum-sepolia")
    act(() => {
      beginNetworkSwitch("sandbox", "ethereum-sepolia")
    })
    expect(result.current).toBe("sandbox")
  })

  it("mounts the page's client tree again when the new mode arrives, keeping the header", () => {
    const view = render(<App mode="sandbox" />)
    expect(mounts.page).toBe(1)
    expect(mounts.header).toBe(1)

    act(() => {
      beginNetworkSwitch("ethereum-sepolia", "sandbox")
    })
    // Until the refreshed server render arrives, the page stays as it is.
    expect(mounts.page).toBe(1)

    view.rerender(<App mode="ethereum-sepolia" />)
    expect(mounts.page).toBe(2)
    expect(mounts.header).toBe(1)
    expect(currentNetworkMode()).toBe("ethereum-sepolia")
  })

  it("shows the switch status and the target mode's notice while it loads, and keeps that notice once it lands", () => {
    const view = render(<App mode="sandbox" />)
    expect(screen.getByTestId("network-notice")).toBeTruthy()

    act(() => {
      beginNetworkSwitch("ethereum-sepolia", "sandbox")
    })
    expect(screen.getByTestId("network-switch-status").textContent).toContain("Switching to Ethereum Sepolia…")
    // The notice stays through the switch and already names the target mode.
    expect(screen.getByTestId("network-notice").textContent).toBe(
      "You're on {network}. Testnet tokens have no real value.".replace("{network}", "Ethereum Sepolia"),
    )

    view.rerender(<App mode="ethereum-sepolia" />)
    expect(networkSwitchState()).toBeNull()
    expect(screen.queryByTestId("network-switch-status")).toBeNull()
    expect(screen.getByTestId("network-notice").textContent).toBe(
      "You're on {network}. Testnet tokens have no real value.".replace("{network}", "Ethereum Sepolia"),
    )
  })

  // QA F-046: a fade from opacity 0 on page load kept the notice, the largest text on a phone, out of the Largest
  // Contentful Paint until after hydration (mobile LCP 4.2–7.4 s).
  it("paints the page-load notice at once and fades the notice in only for a switch", () => {
    const view = render(<App mode="sandbox" />)
    expect(screen.getByTestId("network-notice-slot").className).not.toContain("network-notice-swap")

    act(() => {
      beginNetworkSwitch("ethereum-sepolia", "sandbox")
    })
    expect(screen.getByTestId("network-notice-slot").className).toContain("network-notice-swap")

    view.rerender(<App mode="ethereum-sepolia" />)
    expect(networkSwitchState()).toBeNull()
    expect(screen.getByTestId("network-notice-slot").className).toContain("network-notice-swap")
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

  it("offers Retry and a way back when the Sandbox fails to start", async () => {
    sessionStorage.setItem(SANDBOX_SESSION_STORAGE_KEY, "{}")
    engine.ready = new Promise(() => undefined)
    const view = render(<App mode="ethereum-sepolia" />)
    act(() => {
      beginNetworkSwitch("sandbox", "ethereum-sepolia")
    })
    view.rerender(<App mode="sandbox" />)
    act(() => {
      window.dispatchEvent(new CustomEvent(SANDBOX_FAILURE_EVENT))
    })

    const banner = screen.getByTestId("network-switch-banner")
    expect(banner.textContent).toContain("Something went wrong.")
    expect(mounts.page).toBe(2)

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    })
    // Retry mounts the tree again for a fresh start.
    await vi.waitFor(() => expect(mounts.page).toBe(3))
    expect(networkSwitchState()).toMatchObject({ target: "sandbox", phase: "loading" })
    expect(nav.router.refresh).toHaveBeenCalled()

    act(() => {
      window.dispatchEvent(new CustomEvent(SANDBOX_FAILURE_EVENT))
    })
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Back to Ethereum Sepolia" }))
    })
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia", from: "sandbox" })
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(assign).not.toHaveBeenCalled()
  })
})
