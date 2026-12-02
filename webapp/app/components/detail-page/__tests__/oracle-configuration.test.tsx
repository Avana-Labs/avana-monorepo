import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { OracleConfigurationSection, type OracleConfiguration } from "../oracle-configuration"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const NOW_MS = 1_800_000_000_000
const ADDRESS = "0x1234567890abcdef1234567890abcdef12345678"

const asset: OracleConfiguration = {
  kind: "asset",
  symbol: "cbBTC",
  oraclePriceUsd: 60_200.28,
  oracleUpdatedAt: NOW_MS / 1000 - 35 * 60,
  marketPriceUsd: 60_256.59,
  oracleContract: { address: ADDRESS, href: `https://etherscan.io/address/${ADDRESS}` },
  feeds: [{ pair: "cbBTC / USD", provider: "Chainlink" }],
}

describe("OracleConfigurationSection", () => {
  it("shows the oracle price, its age on the given clock and the market price", () => {
    render(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS} />)
    const section = screen.getByTestId("oracle-configuration")
    expect(within(section).getByRole("heading", { name: "Oracle Configuration" })).toBeInTheDocument()
    expect(within(section).queryByText("Details of the price feed powering this reserve.")).toBeNull()
    expect(within(section).getByText("$60,200.28")).toBeInTheDocument()
    expect(within(section).getByText("Last price 35m ago")).toBeInTheDocument()
    expect(within(section).getByText("$60,256.59")).toBeInTheDocument()
    expect(within(section).getByTestId("oracle-live-dot")).toHaveAttribute("data-pulse", "0")
  })

  it("lists the oracle contract, provider and administration, and no chart", () => {
    render(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS} />)
    const link = screen.getByRole("link", { name: /0x1234…5678/ })
    expect(link).toHaveAttribute("href", `https://etherscan.io/address/${ADDRESS}`)
    expect(screen.getByText("Oracle Contract")).toBeInTheDocument()
    expect(screen.getByText("Provider")).toBeInTheDocument()
    expect(screen.getByText("Chainlink")).toBeInTheDocument()
    expect(screen.getByText("Administration")).toBeInTheDocument()
    expect(screen.getByText("Aave governance")).toBeInTheDocument()
    expect(screen.queryByTestId("oracle-price-chart")).toBeNull()
  })

  it("leaves out the fields it has no data for", () => {
    render(
      <OracleConfigurationSection
        oracle={{ ...asset, oracleUpdatedAt: null, marketPriceUsd: null, oracleContract: null }}
        nowMs={NOW_MS}
      />,
    )
    expect(screen.queryByText(/Last price/)).toBeNull()
    expect(screen.queryByTestId("oracle-live-dot")).toBeNull()
    expect(screen.queryByText("Market Price")).toBeNull()
    expect(screen.queryByText("Oracle Contract")).toBeNull()
  })

  it("names the LP's price sources on one Provider line, like an asset", () => {
    render(
      <OracleConfigurationSection
        oracle={{
          ...asset,
          kind: "lp",
          symbol: "cbBTC / USDC LP",
          feeds: [
            { pair: "GHO / USD", provider: "Fixed $1 price" },
            { pair: "USDC / USD", provider: "Chainlink" },
          ],
        }}
        nowMs={NOW_MS}
      />,
    )
    expect(screen.getByText("Provider")).toBeInTheDocument()
    expect(screen.getByText("Chainlink")).toBeInTheDocument()
    expect(screen.getByText("Fixed $1 price")).toBeInTheDocument()
    expect(screen.queryByText("Pricing method")).toBeNull()
    expect(screen.queryByText("Token prices")).toBeNull()
  })

  it("labels a price older than the feed's heartbeat as stale", () => {
    render(<OracleConfigurationSection oracle={{ ...asset, heartbeatSeconds: 20 * 60 }} nowMs={NOW_MS} />)
    expect(screen.getByText("Stale price · last updated 35m ago")).toBeInTheDocument()
    expect(screen.queryByTestId("oracle-live-dot")).toBeNull()
  })

  it("keeps the pair label and its price whole when the line wraps", () => {
    render(<OracleConfigurationSection oracle={{ ...asset, kind: "lp", symbol: "WETH / USDC LP" }} nowMs={NOW_MS} />)
    const label = screen.getAllByText("1 WETH / USDC LP")[0]!
    expect(label.className).not.toContain("break-all")
    expect(screen.getByText("$60,200.28").parentElement).toHaveClass("whitespace-nowrap")
  })

  it("pulses the live dot when a new oracle price arrives", () => {
    const { rerender } = render(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS} />)
    rerender(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS + 1_000} />)
    expect(screen.getByTestId("oracle-live-dot")).toHaveAttribute("data-pulse", "0")
    rerender(
      <OracleConfigurationSection
        oracle={{ ...asset, oraclePriceUsd: 60_300, oracleUpdatedAt: NOW_MS / 1000 }}
        nowMs={NOW_MS}
      />,
    )
    expect(screen.getByTestId("oracle-live-dot")).toHaveAttribute("data-pulse", "1")
    expect(screen.getByText("Last price 1s ago")).toBeInTheDocument()
  })
})
