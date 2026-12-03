import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { OracleConfigurationSection, type OracleConfiguration, type OracleFeed } from "../oracle-configuration"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const NOW_MS = 1_800_000_000_000
const ADDRESS = "0x1234567890abcdef1234567890abcdef12345678"
const USDC_FEED = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6"

const usdcFeed: OracleFeed = {
  pair: "USDC / USD",
  provider: "Chainlink",
  source: "feed",
  token: "USDC",
  address: USDC_FEED,
  href: `https://etherscan.io/address/${USDC_FEED}`,
  heartbeatSeconds: 86_400,
  deviationBps: 25,
  decimals: 8,
  priceUsd: 1,
}

const crvusdFeed: OracleFeed = {
  pair: "crvUSD / USD",
  provider: "Avana Sandbox",
  source: "sandbox",
  token: "crvUSD",
  priceUsd: 0.9991,
}

const asset: OracleConfiguration = {
  kind: "asset",
  symbol: "cbBTC",
  oraclePriceUsd: 60_200.28,
  oracleUpdatedAt: NOW_MS / 1000 - 35 * 60,
  marketPriceUsd: 60_256.59,
  oracleContract: { address: ADDRESS, href: `https://etherscan.io/address/${ADDRESS}` },
  feeds: [{ pair: "cbBTC / USD", provider: "Chainlink", priceUsd: 60_200.28 }],
  role: { kind: "loan", asset: "cbBTC" },
}

const pool: OracleConfiguration = {
  kind: "lp",
  symbol: "crvUSD / USDC LP",
  oraclePriceUsd: 1.9957,
  oracleUpdatedAt: NOW_MS / 1000 - 22,
  marketPriceUsd: 1.996,
  oracleContract: null,
  feeds: [crvusdFeed, usdcFeed],
  role: { kind: "collateral", asset: "crvUSD / USDC LP" },
  sandbox: true,
}

/** The desktop table's rows as their cells' text, the Provider cell as its mark's accessible name. */
function tableRows(): string[][] {
  return screen.getAllByTestId("oracle-feed-row").map((row) =>
    [...row.querySelectorAll("td")].map((td, index) =>
      index === 2 ? (td.querySelector("[data-testid=oracle-provider-mark]")?.getAttribute("aria-label") ?? "") : (td.textContent ?? ""),
    ),
  )
}

describe("OracleConfigurationSection", () => {
  it("shows the title and subtitle, then each price as one 1-unit-equals-price line with the oracle price's age", () => {
    render(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS} />)
    const section = screen.getByTestId("oracle-configuration")
    expect(within(section).getByRole("heading", { name: "Oracle Configuration" })).toBeInTheDocument()
    expect(within(section).getByText("Details of the price feed powering this market")).toBeInTheDocument()
    const oracleLine = within(section).getAllByText("1 cbBTC")[0]?.parentElement
    expect(oracleLine).toHaveTextContent("1 cbBTC = $60,200.28")
    expect(oracleLine).toHaveClass("text-[26px]")
    expect(within(section).getByText("Last price 35m ago")).toBeInTheDocument()
    expect(within(section).getAllByText("1 cbBTC")[1]?.parentElement).toHaveTextContent("1 cbBTC = $60,256.59")
    expect(within(section).getByTestId("oracle-live-dot")).toHaveAttribute("data-pulse", "0")
  })

  it("details a chain oracle: its contract, creation, source events and administration, linked", () => {
    render(
      <OracleConfigurationSection
        oracle={{
          ...asset,
          createdHref: `https://sepolia.etherscan.io/address/${ADDRESS}`,
          sourceHref: `https://sepolia.etherscan.io/address/${ADDRESS}#events`,
          admin: { label: "Aave governance", address: ADDRESS, href: `https://sepolia.etherscan.io/address/${ADDRESS}` },
        }}
        nowMs={NOW_MS}
      />,
    )
    const details = screen.getByTestId("oracle-details")
    expect(within(details).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      `https://etherscan.io/address/${ADDRESS}`,
      `https://sepolia.etherscan.io/address/${ADDRESS}`,
      `https://sepolia.etherscan.io/address/${ADDRESS}#events`,
      `https://sepolia.etherscan.io/address/${ADDRESS}`,
    ])
    expect(within(details).getByText("Aave governance")).toBeInTheDocument()
    expect(within(details).getByText("cbBTC / USD · Aave governance")).toBeInTheDocument()
  })

  it("lists a pool's feeds under its collateral, every cell filled and nothing invented", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    const table = screen.getByTestId("oracle-feed-table")
    expect(within(table).getAllByText("Collateral · crvUSD / USDC LP").length).toBeGreaterThan(0)
    expect(tableRows()).toEqual([
      ["crvUSD / USD", "Market", "Avana Sandbox", "Not on chain", "$0.9991"],
      ["USDC / USD", "Price", "Chainlink", "24h / 0.25%", "$1.00"],
    ])
    // The table's Provider cell is the mark alone, its name in the tooltip.
    expect(screen.getAllByTestId("oracle-provider-mark")[1]).toHaveAttribute("title", "Chainlink")
    // How the price is built and the age line sit in the card, under the table.
    expect(within(table).getByText(/Avana's LP oracle values one LP token/)).toBeInTheDocument()
    expect(within(table).getByTestId("oracle-footer")).toHaveTextContent("Last updated 22s ago · Reported by Avana Sandbox, Chainlink")
    expect(screen.queryByText("—")).toBeNull()
    // The Sandbox names its simulated oracle as such, never an invented address, date or transaction.
    const details = within(screen.getByTestId("oracle-details"))
    expect(details.getAllByText("Sandbox (simulated)")).toHaveLength(3)
    expect(details.getByText("None (Sandbox)")).toBeInTheDocument()
    // Each feed's admin is listed under the table, so the table fits beside the prices.
    expect(details.getByText("crvUSD / USD · None (Sandbox)")).toBeInTheDocument()
    expect(details.getByText("USDC / USD · Chainlink multisig")).toBeInTheDocument()
    expect(details.queryByRole("link")).toBeNull()
  })

  it("links a feed's name to its contract on the explorer, and leaves a source without one unlinked", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    const links = screen.getAllByTestId("oracle-feed-link")
    // The table and the phone list both name the USDC feed.
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `https://etherscan.io/address/${USDC_FEED}`,
      `https://etherscan.io/address/${USDC_FEED}`,
    ])
    expect(links[0]).toHaveTextContent("USDC / USD")
  })

  it("names a fixed price and a feed without a recorded deviation for what they are", () => {
    render(
      <OracleConfigurationSection
        oracle={{
          ...pool,
          feeds: [
            { pair: "GHO / USD", provider: "Aave", source: "fixed", priceUsd: 1 },
            { ...usdcFeed, deviationBps: null, heartbeatSeconds: 3_600 },
          ],
        }}
        nowMs={NOW_MS}
      />,
    )
    expect(tableRows()).toEqual([
      ["GHO / USD", "Fixed", "Aave", "Fixed 1:1", "$1.00"],
      ["USDC / USD", "Price", "Chainlink", "1h", "$1.00"],
    ])
    expect(within(screen.getByTestId("oracle-details")).getByText("GHO / USD · None")).toBeInTheDocument()
    expect(tableRows().map((row) => row.length)).toEqual([5, 5
    ])
  })

  it("stacks each feed on a phone: its name, then its values in pairs", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    const cards = screen.getAllByTestId("oracle-feed-card")
    expect(cards).toHaveLength(2)
    const usdc = cards[1]
    if (!usdc) throw new Error("no card")
    expect(within(usdc).getByText("Heartbeat / Deviation")).toBeInTheDocument()
    expect(within(usdc).getByText("24h / 0.25%")).toBeInTheDocument()
  })

  it("adds a Loop market's Loan leg under its collateral", () => {
    render(
      <OracleConfigurationSection
        oracle={{ ...pool, loan: { asset: "USDC", feeds: [usdcFeed] } }}
        nowMs={NOW_MS}
      />,
    )
    expect(screen.getAllByText("Loan · USDC").length).toBeGreaterThan(0)
    expect(screen.getAllByTestId("oracle-feed-row")).toHaveLength(3)
  })

  it("keeps every row while loading, with bars in place of the values", () => {
    const { container } = render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} loading />)
    expect(screen.getAllByTestId("oracle-feed-row")).toHaveLength(2)
    expect(screen.getByTestId("oracle-feed-table")).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByText("$1.9957")).toBeNull()
    expect(screen.getAllByText("1 crvUSD / USDC LP")).toHaveLength(2)
    expect(container.querySelectorAll(".skeleton-shimmer").length).toBeGreaterThan(10)
  })

  it("labels a price older than the feed's heartbeat as stale", () => {
    render(<OracleConfigurationSection oracle={{ ...asset, heartbeatSeconds: 20 * 60 }} nowMs={NOW_MS} />)
    expect(screen.getByText("Stale price · last updated 35m ago")).toBeInTheDocument()
    expect(screen.queryByTestId("oracle-live-dot")).toBeNull()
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
