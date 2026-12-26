import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/earn",
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { LendAssetRow } from "@/app/lib/data/lend-rows"
import { AvanaIdentityContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { LendAssetSpokes } from "../lend-asset-spokes"
import { ownDepositsByMarket, useOwnLendDeposits } from "../use-own-lend-deposits"

afterEach(() => cleanup())

const row = (symbol: string, market: string): LendAssetRow & { marketId: string } => ({
  symbol,
  name: symbol,
  apy: "2.38%",
  apyValue: 2.38,
  totalDepositsPrimary: `1.00M ${symbol}`,
  totalDepositsSecondary: "$1.0M",
  totalDepositsValue: 1_000_000,
  availableLiquidityPrimary: `500K ${symbol}`,
  availableLiquiditySecondary: "$500K",
  availableLiquidityValue: 500_000,
  hub: "0x00000000000000000000000000000000000000e1",
  hubLabel: "Avana Ethereum Hub",
  market,
  marketId: market,
  chainId: 11155111,
})

const investment = (marketId: string, symbol: string, suppliedUsd: number, status = "active") =>
  ({ marketId, symbol, balance: suppliedUsd, suppliedUsd, status }) as never

function renderEarn(investments: unknown[], connected = true) {
  const lend = {
    state: {},
    transactionHistory: [],
    readAdapter: { readPortfolioLend: () => Promise.resolve({ investments, positions: investments, strategyBuckets: [], history: [] }) },
  }
  return render(
    asViewer(
      <LendSessionContext.Provider value={lend as never}>
        <LendAssetSpokes groups={[{ title: "Stablecoins", rows: [row("GHO", "lend-gho"), row("USDC", "lend-usdc")] }]} onDeposit={vi.fn()} />
      </LendSessionContext.Provider>,
      connected,
    ),
  )
}

describe("Earn rows show the wallet's own deposit", () => {
  it("names the deposit under the market the wallet supplied, and only there", async () => {
    renderEarn([investment("lend-gho", "GHO", 999.53)])
    expect((await screen.findAllByText("Your deposit $999.53")).length).toBeGreaterThan(0)
    const usdcRow = [...document.querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes("USDC"))
    expect(usdcRow?.textContent).not.toContain("Your deposit")
  })

  it("shows nothing to a guest", async () => {
    renderEarn([investment("lend-gho", "GHO", 999.53)], false)
    await Promise.resolve()
    expect(screen.queryByText(/Your deposit/)).toBeNull()
  })
})

describe("ownDepositsByMarket", () => {
  it("sums open deposits by market and token, at the shown price", () => {
    const { byMarket, bySymbol } = ownDepositsByMarket(
      [investment("lend-gho", "GHO", 10), investment("lend-gho-2", "GHO", 5), investment("lend-usdc", "USDC", 7, "closed")],
      (symbol) => (symbol === "GHO" ? 2 : undefined),
    )
    expect(byMarket.get("lend-gho")).toBe(20)
    expect(bySymbol.get("gho")).toBe(30)
    expect(byMarket.has("lend-usdc")).toBe(false)
  })
})

describe("useOwnLendDeposits", () => {
  it("drops the last wallet's deposit at once on a wallet switch, even when the new wallet's read fails", async () => {
    const readPortfolioLend = vi.fn((wallet: string) =>
      wallet === "w1"
        ? Promise.resolve({ investments: [investment("lend-gho", "GHO", 50)], positions: [], strategyBuckets: [], history: [] })
        : Promise.reject(new Error("read failed")),
    )
    const lend = { state: {}, transactionHistory: [], readAdapter: { readPortfolioLend } }
    let walletId = "w1"
    const { result, rerender } = renderHook(() => useOwnLendDeposits(), {
      wrapper: ({ children }) => (
        <TransactAccessContext.Provider value="ready">
          <AvanaIdentityContext.Provider value={{ walletId, walletAddress: "0x1" }}>
            <LendSessionContext.Provider value={lend as never}>{children}</LendSessionContext.Provider>
          </AvanaIdentityContext.Provider>
        </TransactAccessContext.Provider>
      ),
    })
    await waitFor(() => expect(result.current({ marketId: "lend-gho", symbol: "GHO" })).toBe(50))
    walletId = "w2"
    rerender()
    expect(result.current({ marketId: "lend-gho", symbol: "GHO" })).toBeUndefined()
    await waitFor(() => expect(readPortfolioLend).toHaveBeenCalledWith("w2"))
    await Promise.resolve()
    expect(result.current({ marketId: "lend-gho", symbol: "GHO" })).toBeUndefined()
  })
})
