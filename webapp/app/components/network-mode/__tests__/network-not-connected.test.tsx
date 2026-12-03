import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({
  pathname: "/lend",
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() },
}))

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/header", () => ({ Header: () => <header data-testid="site-header" /> }))
vi.mock("@/app/components/wrong-network-banner", () => ({ WrongNetworkBanner: () => null }))
vi.mock("@/app/lib/sandbox-mode/reads", () => ({ getSandboxEngine: () => Promise.resolve(), warmSandboxEngine: vi.fn() }))
vi.mock("@/app/lib/sandbox-mode/sandbox-session-providers", () => ({
  SandboxSessionProviders: ({ children }: { children: ReactNode }) => children,
}))
vi.mock("@/app/components/chain-session-tree", () => ({
  ChainSessionProviders: ({ children }: { children: ReactNode }) => children,
}))

import { ConditionalSiteChrome } from "@/app/components/conditional-site-chrome"
import { finishNetworkSwitch, NetworkModeProvider, networkSwitchState } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

function App({ mode }: { mode: NetworkModeId }) {
  return (
    <NetworkModeProvider mode={mode}>
      <ConditionalSiteChrome>
        <main data-testid="page" />
      </ConditionalSiteChrome>
    </NetworkModeProvider>
  )
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
  // A Sepolia build before its services/convex deployment is set up: the chain id, no Convex URL.
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "")
  sessionStorage.clear()
  document.cookie = "avana_network_mode=; max-age=0; path=/"
  nav.pathname = "/lend"
  nav.router.push.mockReset()
  nav.router.refresh.mockReset()
})

afterEach(() => {
  cleanup()
  act(() => finishNetworkSwitch())
  vi.unstubAllEnvs()
})

describe("a chain mode with no deployment data", () => {
  it("shows one coming-soon panel in place of a product page, and its button switches back to Sandbox", () => {
    render(<App mode="ethereum-sepolia" />)
    expect(screen.queryByTestId("page")).toBeNull()
    expect(screen.getByTestId("site-header")).toBeInTheDocument()
    const panel = screen.getByTestId("network-not-connected")
    expect(panel).toHaveTextContent("Sepolia is coming soon")
    expect(panel).toHaveTextContent("This network isn't connected yet. Use Sandbox to try every feature.")

    fireEvent.click(screen.getByRole("button", { name: "Use Sandbox" }))
    expect(networkSwitchState()).toMatchObject({ target: "sandbox", from: "ethereum-sepolia" })
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })

  it("shows the same panel on detail and action routes, never their 404", () => {
    for (const pathname of ["/", "/portfolio", "/lend/markets/weth-usdc", "/actions/borrow/weth", "/umbrella"]) {
      nav.pathname = pathname
      render(<App mode="ethereum-sepolia" />)
      expect(screen.getByTestId("network-not-connected")).toBeInTheDocument()
      expect(screen.queryByTestId("page")).toBeNull()
      cleanup()
    }
  })

  it("covers a chain id this build does not deploy too, and leaves Ask AI's page", () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    render(<App mode="ethereum-sepolia" />)
    expect(screen.getByTestId("network-not-connected")).toBeInTheDocument()
    cleanup()

    nav.pathname = "/ask"
    render(<App mode="ethereum-sepolia" />)
    expect(screen.getByTestId("page")).toBeInTheDocument()
  })

  it("keeps the page on a Sepolia build with its deployment, and in Sandbox", () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
    render(<App mode="ethereum-sepolia" />)
    expect(screen.getByTestId("page")).toBeInTheDocument()
    expect(screen.queryByTestId("network-not-connected")).toBeNull()
    cleanup()

    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "")
    render(<App mode="sandbox" />)
    expect(screen.getByTestId("page")).toBeInTheDocument()
    expect(screen.queryByTestId("network-not-connected")).toBeNull()
  })
})
