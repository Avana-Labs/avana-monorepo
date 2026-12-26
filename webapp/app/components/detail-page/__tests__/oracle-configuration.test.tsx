import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { lpPerThousand, OracleConfigurationSection, type OracleConfiguration, type OracleFeed } from "../oracle-configuration"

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
    // C29 (version C): no paragraph on how the price is built, and the contract at the end of the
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
    // No group row naming the market's side, and the cadence column is "Updates".
    expect(within(table).queryByText(/Collateral ·/)).toBeNull()
    expect(within(table).getByRole("columnheader", { name: "Updates" })).toBeInTheDocument()
    expect(tableRows()).toEqual([
      ["crvUSD / USD", "Avana", "Not on chain", "$0.9991"],
      ["USDC / USD", "Chainlink", "24h / 0.25%", "$1.00"],
    ])
    // No Type column.
    expect(within(table).queryByRole("columnheader", { name: "Type" })).toBeNull()
    expect(screen.queryByText("—")).toBeNull()
    // No "Last updated · Reported by" line; the price column's "Last price" says the age.
    expect(within(table).queryByText(/Last updated|Reported by/)).toBeNull()
    // No contract is named without an address.
    expect(screen.queryByTestId("oracle-address-chip")).toBeNull()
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

  it("labels a price older than the feed's heartbeat as stale", () => {
    render(<OracleConfigurationSection oracle={{ ...asset, heartbeatSeconds: 20 * 60 }} nowMs={NOW_MS} />)
    expect(screen.getByText("Stale price · last updated 35m ago")).toBeInTheDocument()
    expect(screen.queryByTestId("oracle-live-dot")).toBeNull()
  })

  it("does not call a price stale minutes past its heartbeat, while the next round lands", () => {
    render(<OracleConfigurationSection oracle={{ ...asset, heartbeatSeconds: 30 * 60 }} nowMs={NOW_MS} />)
    expect(screen.getByText("Last price 35m ago")).toBeInTheDocument()
  })
})

describe("an LP's oracle price", () => {
  it("reads for $1,000 of its tokens, so two pools with vault tokens of different sizes compare", () => {
    const big = lpPerThousand({ kind: "lp", symbol: "WBTC / cbBTC LP", oraclePriceUsd: 987.36, marketPriceUsd: 988.0 })
    const small = lpPerThousand({ kind: "lp", symbol: "WBTC / tBTC LP", oraclePriceUsd: 0.986871, marketPriceUsd: 0.9875 })
    expect(big.perThousand && small.perThousand).toBe(true)
    expect(big.value).toBeCloseTo(999.35, 2)
    expect(small.value).toBeCloseTo(999.36, 2)
  })

  it("stays per token without a market price, and for a plain token", () => {
    expect(lpPerThousand({ kind: "lp", symbol: "A / B LP", oraclePriceUsd: 5, marketPriceUsd: null })).toEqual({ value: 5, perThousand: false })
    expect(lpPerThousand({ kind: "asset", symbol: "cbBTC", oraclePriceUsd: 60_000, marketPriceUsd: 60_010 })).toEqual({ value: 60_000, perThousand: false })
  })
})
