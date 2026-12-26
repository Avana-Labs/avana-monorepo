import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { PortfolioGreeting } from "../portfolio-hero"

const WALLET = "0x00000000000000000000000000000000000000aa"
const read = vi.hoisted(() => ({ profile: undefined as undefined | null | { preferences?: { name?: string } } }))

vi.mock("@/app/components/charts/market-hero-chart", () => ({ MarketHeroChart: () => null }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: () => undefined,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/convex/tab-state", () => ({ useTabRead: () => read.profile }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => ({ walletId: WALLET }) }))
vi.mock("@/app/lib/transact-access", () => ({ useTransactAccess: () => "ready" }))

const renderGreeting = () =>
  render(
    <DisplayPreferencesProvider>
      <PortfolioGreeting />
    </DisplayPreferencesProvider>,
  )

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  read.profile = undefined
})

describe("Portfolio greeting after a refresh", () => {
  it("waits on a first visit, when the name was never read", () => {
    renderGreeting()
    expect(screen.getByTestId("portfolio2-greeting").querySelector(".skeleton-shimmer")).not.toBeNull()
  })

  it("paints the name this device last read while the profile loads", () => {
    read.profile = { preferences: { name: "Sam" } }
    renderGreeting()
    expect(screen.getByTestId("portfolio2-greeting")).toHaveTextContent("Sam")
    cleanup()
    read.profile = undefined
    renderGreeting()
    expect(screen.getByTestId("portfolio2-greeting")).toHaveTextContent("Sam")
    expect(screen.getByTestId("portfolio2-greeting").querySelector(".skeleton-shimmer")).toBeNull()
  })

  it("paints the greeting at once for a wallet known to have no name", () => {
    read.profile = null
    renderGreeting()
    cleanup()
    read.profile = undefined
    renderGreeting()
    expect(screen.getByTestId("portfolio2-greeting").textContent).toMatch(/Good|Hi/)
    expect(screen.getByTestId("portfolio2-greeting").querySelector(".skeleton-shimmer")).toBeNull()
  })
})
