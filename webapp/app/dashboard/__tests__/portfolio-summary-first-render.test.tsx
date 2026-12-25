import { render } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({
  useConvexProductWalletBalances: () => [],
}))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ useCanonicalPriceFor: () => () => undefined }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useBorrowSessionContext: () => ({ positionsLoaded: true, state: { accounts: {}, markets: {} } }),
  useLendSessionContext: () => ({ positionsLoaded: true, state: { markets: {}, positions: {} } }),
}))
vi.mock("@/app/lib/lend-system/read-model", () => ({
  buildPortfolioLendData: () => {
    throw new Error("no session")
  },
}))

import { useDashboardPortfolioSummary } from "../use-dashboard-portfolio-summary"

const WALLET = "0x00000000000000000000000000000000000000aa"
let seen: boolean[] = []

function Summary() {
  seen.push(useDashboardPortfolioSummary(WALLET).ready)
  return null
}

afterEach(() => {
  seen = []
})

describe("the portfolio summary of a page drawn in the browser", () => {
  it("is ready in its first render when every input is in, with no loading render before it", () => {
    render(<Summary />)
    expect(seen[0]).toBe(true)
    expect(seen).not.toContain(false)
  })

  it("is not ready in the server's page, which holds no wallet's figures", () => {
    renderToString(<Summary />)
    expect(seen).toEqual([false])
  })
})
