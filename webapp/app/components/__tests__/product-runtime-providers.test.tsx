import { cleanup, render, screen } from "@testing-library/react"
import { lazy, Suspense, type ComponentType, type ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ pathname: "/", isSignedIn: false, isDesktop: false }))
vi.mock("@/app/lib/use-media-query", () => ({ useMediaQuery: () => state.isDesktop }))

vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({
  useSiweAuth: () => ({ isSignedIn: state.isSignedIn }),
  useSiweToken: () => (state.isSignedIn ? "token" : null),
}))
vi.mock("@/app/lib/test-mode", () => ({ shouldUseOpenGateSession: () => false }))
vi.mock("next/dynamic", () => ({
  default: (load: () => Promise<ComponentType<{ children: ReactNode }>>) => {
    const Component = lazy(async () => ({ default: await load() }))
    return ({ children }: { children: ReactNode }) => (
      <Suspense fallback={null}>
        <Component>{children}</Component>
      </Suspense>
    )
  },
}))
vi.mock("@/app/components/avana-session-providers", () => ({
  ProductSessionRuntime: ({ children }: { children: ReactNode }) => (
    <div data-testid="session-providers">{children}</div>
  ),
}))
vi.mock("@/app/components/public-market-prices", () => ({
  PublicMarketPrices: ({ children }: { children: ReactNode }) => <div data-testid="public-prices">{children}</div>,
}))
vi.mock("@/app/lib/prices/token-prices-context", () => ({
  TokenPricesProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

import { mountsSessionAtOnce, ProductRuntimeProviders } from "../product-runtime-providers"

afterEach(() => {
  cleanup()
  state.isSignedIn = false
  state.isDesktop = false
})

describe("ProductRuntimeProviders for guests", () => {
  it.each(["/borrow/collateral/usdc-usdt", "/borrow/assets/usdc", "/earn/assets/usdc"])("keeps the page mounted across the desktop breakpoint on %s", async (pathname) => {
    state.pathname = pathname
    const { rerender } = render(<ProductRuntimeProviders><p>page</p></ProductRuntimeProviders>)
    const page = await screen.findByText("page")
    state.isDesktop = true
    rerender(<ProductRuntimeProviders><p>page</p></ProductRuntimeProviders>)
    expect(await screen.findByText("page")).toBe(page)
    expect(screen.getByTestId("public-prices")).toContainElement(page)
    expect(screen.queryByTestId("session-providers")).toBeNull()
  })

  it.each(["/", "/ask"])("starts without a product session on %s", (pathname) => {
    state.pathname = pathname
    render(<ProductRuntimeProviders>page</ProductRuntimeProviders>)
    expect(screen.queryByTestId("session-providers")).toBeNull()
    expect(screen.getByText("page")).toBeInTheDocument()
  })

  it.each(["/borrow", "/earn", "/borrow/collateral/usdc-usdt", "/borrow/assets/usdc", "/earn/assets/usdc"])("mounts only live public prices on %s", async (pathname) => {
    state.pathname = pathname
    render(<ProductRuntimeProviders>page</ProductRuntimeProviders>)
    expect(await screen.findByTestId("public-prices")).toHaveTextContent("page")
    expect(screen.queryByTestId("session-providers")).toBeNull()
  })

  it.each(["/actions/deposit", "/actions/swap"])("keeps the product session on %s", async (pathname) => {
    state.pathname = pathname
    render(<ProductRuntimeProviders>page</ProductRuntimeProviders>)
    expect(await screen.findByTestId("session-providers")).toHaveTextContent("page")
  })

  it.each(["/borrow", "/borrow/collateral/usdc-usdt", "/earn/assets/usdc"])("keeps the signed-in session on %s", async (pathname) => {
    state.pathname = pathname
    state.isSignedIn = true
    render(<ProductRuntimeProviders>page</ProductRuntimeProviders>)
    expect(await screen.findByTestId("session-providers")).toHaveTextContent("page")
    expect(screen.queryByTestId("public-prices")).toBeNull()
  })
})

// The session's code starts loading as the layout's code runs only where the page mounts it whoever the visitor is:
// a guest's Borrow, Earn or Ask page in a chain mode never runs it, and must not download it.
describe("where the session's code starts loading with the page", () => {
  it.each(["/", "/borrow", "/earn/assets/usdc", "/ask", "/support-center"])("starts on every Sandbox page (%s)", (pathname) => {
    expect(mountsSessionAtOnce(pathname, true)).toBe(true)
  })

  it.each(["/loop", "/actions/swap", "/portfolio", "/actions/deposit", "/activity/abc"])(
    "starts in a chain mode on %s, which has no guest view",
    (pathname) => {
      expect(mountsSessionAtOnce(pathname, false)).toBe(true)
    },
  )

  it.each(["/", "/borrow", "/borrow/collateral/usdc-usdt", "/earn", "/ask", "/support-center"])(
    "waits for the render in a chain mode on %s",
    (pathname) => {
      expect(mountsSessionAtOnce(pathname, false)).toBe(false)
    },
  )
})
