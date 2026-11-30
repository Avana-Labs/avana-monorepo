import { render, screen } from "@testing-library/react"
import { useContext, type ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"

vi.mock("@/app/components/avana-session-providers", () => ({
  AvanaSessionProviders: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: false }))
vi.mock("@/app/components/home-page-workspace-runtime", () => ({
  HomePageWorkspaceRuntime: () => {
    const prices = useContext(TokenPricesContext)
    return <div>Oracle price: {prices.eth}</div>
  },
}))

import { HomePageGuestRuntime } from "../home-page-guest-runtime"

describe("HomePageGuestRuntime", () => {
  it("keeps the server price seed when the full runtime mounts", () => {
    render(
      <TokenPricesContext.Provider value={{ eth: 3000 }}>
        <HomePageGuestRuntime initialMode="borrow" />
      </TokenPricesContext.Provider>,
    )
    expect(screen.getByText("Oracle price: 3000")).toBeInTheDocument()
  })
})
