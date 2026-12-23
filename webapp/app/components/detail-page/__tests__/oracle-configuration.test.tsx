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
  provider: "Avana",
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
}

/** The desktop table's rows as their cells' text. */
function tableRows(): string[][] {
  return screen
    .getAllByTestId("oracle-feed-row")
    .map((row) => [...row.querySelectorAll("td")].map((td) => td.textContent ?? ""))
}

describe("OracleConfigurationSection", () => {
  it("shows each price on one line with its unit under it, the price's age and the contract", () => {
    render(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS} />)
    const section = screen.getByTestId("oracle-configuration")
    // The section title matches every other section title on the detail page.
    expect(within(section).getByRole("heading", { name: "Oracle configuration" })).toHaveClass(
      "text-[17px]",
      "md:text-[18px]",
      "font-normal",
    )
    const figure = within(section).getAllByText("$60,200.28")[0]!
    expect(figure).toHaveClass("whitespace-nowrap")
    expect(figure.parentElement).toHaveClass("text-[20px]")
    expect(within(section).getByText("per cbBTC")).toHaveClass("text-[12px]", "text-muted-foreground")
    expect(within(section).getByText("Last price 35m ago")).toBeInTheDocument()
    // The oracle price alone: no market price beside it.
    expect(within(section).queryByText("$60,256.59")).toBeNull()
    expect(within(section).queryByText("Market Price")).toBeNull()
    // C29 (Josue, 7 Dec 2026, version C): no paragraph on how the price is built, and the contract at the end of the
    // section's title row, named in its copy button.
    expect(within(section).queryByText(/Aave V4's oracle reads this asset's price/)).toBeNull()
    const title = within(section).getByRole("heading", { name: "Oracle configuration" })
    expect(title.nextElementSibling).toBe(screen.getByTestId("oracle-contract"))
    expect(within(screen.getByTestId("oracle-contract")).getByTestId("oracle-address-chip")).toBeInTheDocument()
    expect(within(section).getByRole("button", { name: /^Copy address Oracle Contract/ })).toBeInTheDocument()
    expect(within(section).getByTestId("oracle-live-dot")).toHaveAttribute("data-pulse", "0")
  })

  it("lists a pool's feeds under its collateral, every cell filled and nothing invented", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    const table = screen.getByTestId("oracle-feed-table")
    // C34: no group row naming the market's side, and the cadence column is "Updates".
    expect(within(table).queryByText(/Collateral ·/)).toBeNull()
    expect(within(table).getByRole("columnheader", { name: "Updates" })).toBeInTheDocument()
    expect(tableRows()).toEqual([
      ["crvUSD / USD", "Avana", "Not on chain", "$0.9991"],
      ["USDC / USD", "Chainlink", "24h / 0.25%", "$1.00"],
    ])
    // No Type column.
    expect(within(table).queryByRole("columnheader", { name: "Type" })).toBeNull()
    expect(screen.queryByText("—")).toBeNull()
    // C29: no "Last updated · Reported by" line; the price column's "Last price" says the age.
    expect(within(table).queryByText(/Last updated|Reported by/)).toBeNull()
    // No contract is named without an address.
    expect(screen.queryByTestId("oracle-address-chip")).toBeNull()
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
      ["GHO / USD", "Aave", "Fixed 1:1", "$1.00"],
      ["USDC / USD", "Chainlink", "1h", "$1.00"],
    ])
  })

  it("stacks each feed on a phone: its name, then its values in pairs", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    const cards = screen.getAllByTestId("oracle-feed-card")
    expect(cards).toHaveLength(2)
    const usdc = cards[1]
    if (!usdc) throw new Error("no card")
    expect(within(usdc).getByText("Updates")).toBeInTheDocument()
    expect(within(usdc).getByText("24h / 0.25%")).toBeInTheDocument()
  })

  it("keeps every row while loading, with bars in place of the values", () => {
    const { container } = render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} loading />)
    expect(screen.getAllByTestId("oracle-feed-row")).toHaveLength(2)
    expect(screen.getByTestId("oracle-feed-table")).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByText("$1.9957")).toBeNull()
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
