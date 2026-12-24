import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { PortfolioSupplyPosition } from "@/app/lib/data/providers/portfolio/types"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "en" }) }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkModeUndeployed: () => false }))
vi.mock("@/app/components/token-icon", () => ({ TokenIcon: ({ symbol }: { symbol: string }) => <span data-token-icon={symbol} /> }))

import { EarnTab, type usePortfolioLendData } from "../tabs/earn-tab"

afterEach(cleanup)

const deposit: PortfolioSupplyPosition = {
  id: "gho",
  marketId: "gho",
  symbol: "GHO",
  name: "GHO",
  balance: 20_000,
  priceUsd: 1,
  suppliedUsd: 20_000,
  earnedUsd: 4,
  dailyEarnedUsd: 2.77,
  apyPct: 5.05,
  interestUsd: 4,
  interestAsOfMs: Date.now(),
}

function renderEarnTab() {
  const lend = {
    data: { investments: [deposit], positions: [], strategyBuckets: [], history: [] },
    loaded: true,
    lendSession: { positionsLoaded: true, state: { markets: { gho: { supplyApy: 0.0505, riskPremiumApy: 0.0099, asset: { symbol: "GHO" } } } } },
    walletId: "0x0000000000000000000000000000000000000a11",
  } as unknown as ReturnType<typeof usePortfolioLendData>
  return render(
    <DisplayPreferencesProvider>
      <EarnTab lend={lend} depositable={[]} />
    </DisplayPreferencesProvider>,
  )
}

// QA 23 Dec (375px): My deposits showed Deposited alone, with no "+$x today" line under it; the line sat on the Earned
// cell, which a phone hides. The owner asked for the small green lines on phones too.
describe("Portfolio Earn tab, My deposits", () => {
  it("puts today's line under Deposited on a phone, one line, and keeps it under Earned from sm", () => {
    renderEarnTab()
    const row = screen.getByTestId("portfolio2-earn-deposit")
    const phone = within(row).getByTestId("earn-deposit-today-phone")
    expect(phone.textContent).toMatch(/^.*\$\d+\.\d{2} today$/)
    // Phones only: from sm the Earned column shows it, so desktop reads it once.
    expect(phone.className.split(" ")).toContain("sm:hidden")
    // One line: the caption truncates, never wraps to a second.
    expect(phone.parentElement!.className.split(" ")).toContain("truncate")
    expect(phone.closest("td")!.textContent).toContain("$20,000.00")
    // The Earned cell keeps its own line for sm and up.
    expect(within(row).getAllByText(/today$/)).toHaveLength(2)
  })
})
