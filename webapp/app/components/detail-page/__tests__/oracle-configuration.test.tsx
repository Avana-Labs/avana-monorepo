import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { shortContractAddress } from "@/app/lib/detail-page/contract-address"
import { OracleConfigurationSection, type OracleConfiguration, type OracleFeed } from "../oracle-configuration"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const NOW_MS = 1_800_000_000_000
const ADDRESS = "0x1234567890abcdef1234567890abcdef12345678"
const USDC_FEED = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6"
const ETH_FEED = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419"

const usdcFeed: OracleFeed = {
  pair: "USDC / USD",
  provider: "Chainlink",
  token: "USDC",
  address: USDC_FEED,
  href: `https://etherscan.io/address/${USDC_FEED}`,
  heartbeatSeconds: 86_400,
  deviationBps: 25,
  decimals: 8,
  updatedAt: NOW_MS / 1000 - 2 * 60,
}

const ethFeed: OracleFeed = {
  pair: "ETH / USD",
  provider: "Chainlink",
  token: "WETH",
  address: ETH_FEED,
  href: `https://etherscan.io/address/${ETH_FEED}`,
  heartbeatSeconds: 3_600,
  deviationBps: 50,
  decimals: 8,
  updatedAt: NOW_MS / 1000 - 5 * 60,
}

const asset: OracleConfiguration = {
  kind: "asset",
  symbol: "cbBTC",
  oraclePriceUsd: 60_200.28,
  oracleUpdatedAt: NOW_MS / 1000 - 35 * 60,
  marketPriceUsd: 60_256.59,
  oracleContract: { address: ADDRESS, href: `https://etherscan.io/address/${ADDRESS}` },
  feeds: [{ pair: "cbBTC / USD", provider: "Chainlink" }],
}

const pool: OracleConfiguration = {
  kind: "lp",
  symbol: "WETH / USDC LP",
  oraclePriceUsd: 1.9957,
  oracleUpdatedAt: NOW_MS / 1000 - 60,
  marketPriceUsd: 1.996,
  oracleContract: { address: ADDRESS, href: `https://sepolia.etherscan.io/address/${ADDRESS}` },
  feeds: [ethFeed, usdcFeed],
}

/** The grid's cells by label, in order. */
function cellLabels(): string[] {
  return screen.getAllByTestId("oracle-cell").map((cell) => cell.getAttribute("data-label") ?? "")
}

const FEED_LABELS = ["Price Feed", "Feed Address", "Heartbeat", "Deviation Threshold", "Decimals", "Last Update"]

describe("OracleConfigurationSection", () => {
  it("shows the oracle price on one line with its unit under it, its age on the given clock and the market price", () => {
    render(<OracleConfigurationSection oracle={asset} nowMs={NOW_MS} />)
    const section = screen.getByTestId("oracle-configuration")
    expect(within(section).getByRole("heading", { name: "Oracle Configuration" })).toBeInTheDocument()
    const figure = within(section).getByText("$60,200.28")
    expect(figure).toHaveClass("whitespace-nowrap", "text-[20px]")
    expect(within(section).getAllByText("per cbBTC")).toHaveLength(2)
    expect(within(section).getAllByText("per cbBTC")[0]).toHaveClass("text-[12px]", "text-muted-foreground")
    expect(within(section).getByText("Last price 35m ago")).toBeInTheDocument()
    expect(within(section).getByText("$60,256.59")).toHaveClass("whitespace-nowrap", "text-[20px]")
    expect(within(section).getByTestId("oracle-live-dot")).toHaveAttribute("data-pulse", "0")
    expect(within(section).queryByText(/^1 cbBTC/)).toBeNull()
  })

  it("renders every field of a pool in one two-column grid: prices, contract, provider and both feeds", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    const grid = screen.getByTestId("oracle-grid")
    expect(grid).toHaveClass("grid-cols-1", "sm:grid-cols-2")
    expect(cellLabels()).toEqual(["Oracle Price", "Market Price", "Oracle Contract", "Provider", ...FEED_LABELS, ...FEED_LABELS])
    // An even number of cells: no row leaves its second column empty.
    expect(cellLabels().length % 2).toBe(0)
    expect(screen.getAllByText("per WETH / USDC LP")).toHaveLength(2)
    expect(screen.getByText("$1.9957")).toHaveClass("whitespace-nowrap")
    expect(screen.getAllByTestId("oracle-feed-pair").map((pair) => pair.textContent)).toEqual(["ETH / USD", "USDC / USD"])
    expect(screen.getByText(shortContractAddress(ETH_FEED))).toBeInTheDocument()
    expect(screen.getByText(shortContractAddress(USDC_FEED))).toBeInTheDocument()
    expect(screen.getByText("1 hour")).toBeInTheDocument()
    expect(screen.getByText("24 hours")).toBeInTheDocument()
    expect(screen.getByText("0.5%")).toBeInTheDocument()
    expect(screen.getByText("0.25%")).toBeInTheDocument()
    expect(screen.getAllByText("8")).toHaveLength(2)
    expect(screen.getByText("5m ago")).toBeInTheDocument()
    expect(screen.getByText("2m ago")).toBeInTheDocument()
    expect(screen.getByText("Chainlink")).toBeInTheDocument()
    expect(screen.queryByText("—")).toBeNull()
  })

  it("gives every address the copy button and the explorer link it carries", () => {
    render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} />)
    expect(screen.getAllByTestId("oracle-address-chip")).toHaveLength(3)
    expect(screen.getByRole("button", { name: `Copy address ${USDC_FEED}` })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: `Copy address ${ADDRESS}` })).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: "View on explorer" }).map((link) => link.getAttribute("href"))).toEqual([
      `https://sepolia.etherscan.io/address/${ADDRESS}`,
      `https://etherscan.io/address/${ETH_FEED}`,
      `https://etherscan.io/address/${USDC_FEED}`,
    ])
  })

  it("renders every field of a single asset once", () => {
    render(<OracleConfigurationSection oracle={{ ...asset, feeds: [usdcFeed] }} nowMs={NOW_MS} />)
    expect(cellLabels()).toEqual(["Oracle Price", "Market Price", "Oracle Contract", "Provider", ...FEED_LABELS])
    expect(screen.getByText("USDC / USD")).toBeInTheDocument()
    expect(screen.getAllByTestId("oracle-address-chip")).toHaveLength(2)
  })

  it("shows — for every value it has no source for, and keeps the cell", () => {
    render(
      <OracleConfigurationSection
        oracle={{ ...asset, oracleUpdatedAt: null, marketPriceUsd: null, oracleContract: null }}
        nowMs={NOW_MS}
      />,
    )
    expect(cellLabels()).toEqual(["Oracle Price", "Market Price", "Oracle Contract", "Provider", ...FEED_LABELS])
    // Market price, oracle contract, feed address, heartbeat, deviation, decimals and last update.
    expect(screen.getAllByText("—")).toHaveLength(7)
    expect(screen.queryByText(/Last price/)).toBeNull()
    expect(screen.queryByTestId("oracle-live-dot")).toBeNull()
    expect(screen.queryByTestId("oracle-address-chip")).toBeNull()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("keeps every cell while loading, with a bar in place of each value", () => {
    const { container } = render(<OracleConfigurationSection oracle={pool} nowMs={NOW_MS} loading />)
    expect(cellLabels()).toHaveLength(16)
    expect(screen.getByTestId("oracle-grid")).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByText("—")).toBeNull()
    expect(screen.queryByText("$1.9957")).toBeNull()
    expect(screen.queryByTestId("oracle-address-chip")).toBeNull()
    expect(container.querySelectorAll(".skeleton-shimmer").length).toBeGreaterThan(10)
  })

  it("names the LP's price sources on one Provider line each", () => {
    render(
      <OracleConfigurationSection
        oracle={{
          ...pool,
          feeds: [
            { pair: "GHO / USD", provider: "Fixed $1 price" },
            { pair: "USDC / USD", provider: "Chainlink" },
          ],
        }}
        nowMs={NOW_MS}
      />,
    )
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
