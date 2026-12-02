import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LoopCollateralTable, type DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import type { LoopPositionLiveApy } from "@/app/dashboard/dashboard-tab-metrics"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

const push = vi.fn()
let showDollarAmounts = true

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}))

vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts }),
  useOptionalLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD" }),
}))

const market = {
  id: "eth-usdt--usdt",
  poolSlug: "eth-usdt",
  pairLabel: "ETH / USDT",
  token0: { symbol: "ETH" },
  token1: { symbol: "USDT" },
  debt: { symbol: "USDT" },
} as unknown as LoopMarket

const position = {
  id: "demo-wallet:eth-usdt",
  marketSlug: "eth-usdt",
  leverage: 2,
  healthFactor: 1.45,
  collateralValueUsd: 7000,
  debtValueUsd: 3500,
  liquidationPriceUsd: 2100,
} as unknown as LoopPosition

const rows: DashboardLoopRow[] = [{ position, market, netApyPct: 3.2 }]

describe("LoopCollateralTable", () => {
  afterEach(() => {
    cleanup()
    showDollarAmounts = true
  })

  it("hides zero-exposure ghost positions and shows a clean empty state", () => {
    render(<LoopCollateralTable rows={[{ ...rows[0]!, position: { ...position, collateralValueUsd: 0 } }]} />)

    expect(screen.getByText("No active Loop positions")).toBeTruthy()
    expect(screen.queryByText("ETH / USDT")).toBeNull()
    expect(screen.queryByText("1 loop")).toBeNull()
  })

  it("shows the projected liquidation price, tagged with the collateral token", () => {
    render(<LoopCollateralTable rows={rows} />)

    expect(screen.getAllByText(/\$2,100/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Liq\. .*\(ETH\)/).length).toBeGreaterThan(0)
    expect(screen.getByRole("columnheader", { name: /RISK/i })).toBeTruthy()
  })

  it("renders one compact My Loops table with one action per position", () => {
    render(<LoopCollateralTable rows={rows} />)

    expect(screen.getByRole("heading", { name: "My Loops" })).toBeTruthy()
    expect(screen.getByText("1 loop")).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: /LOOP/i })).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: /VALUE/i })).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: /APY/i })).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: /RISK/i })).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Manage" })).toHaveLength(1)
    // Loop identity is a compact "COLLATERAL / BORROW" pair with leverage on the caption line below it.
    expect(screen.getAllByText("ETH / USDT")).toHaveLength(1)
    expect(screen.getAllByText(/2\.00x leverage/).length).toBeGreaterThan(0)
    // Value cell = equity primary + exposure ("Exp.") subtitle.
    expect(screen.getAllByText("$3.5K").length).toBeGreaterThan(0)
    expect(screen.getAllByText(/\$7\.0K/).length).toBeGreaterThan(0)
    // No transaction pills on the rows: the row-open arrow is the only action.
    expect(screen.queryByRole("link", { name: /Deleverage|Close|Loop more/ })).toBeNull()
  })

  it("names a routed debt after the pool pair", () => {
    const gho = {
      ...market,
      pairLabel: "USDC / USDT",
      token0: { symbol: "USDC" },
      token1: { symbol: "USDT" },
      debt: { symbol: "GHO" },
    } as unknown as LoopMarket
    render(<LoopCollateralTable rows={[{ ...rows[0]!, market: gho }]} />)
    expect(screen.getByText("USDC / USDT / GHO")).toBeTruthy()
  })

  it("renders per-loop Net APY and live carry when apy terms are supplied", () => {
    const netApyByPosition = new Map<string, LoopPositionLiveApy>([
      [position.id, { netApyPct: 6.2, carry: { ratePerYearUsd: 217, baseUsd: 12.5, accrualSinceMs: Date.now() } }],
    ])
    render(<LoopCollateralTable rows={rows} netApyByPosition={netApyByPosition} />)

    expect(screen.getAllByText("+6.20%").length).toBeGreaterThan(0)
    expect(screen.getAllByText(/\$12\.5/).length).toBeGreaterThan(0)
  })

  it("shows a dash for the carry when the loop's opening time is unknown", () => {
    const netApyByPosition = new Map<string, LoopPositionLiveApy>([[position.id, { netApyPct: -1.5, carry: null }]])
    render(<LoopCollateralTable rows={rows} netApyByPosition={netApyByPosition} />)

    expect(screen.getByText("-1.50%")).toBeTruthy()
    expect(screen.getAllByText("—").length).toBeGreaterThan(0)
  })

  it("renders a dash when a position has no liquidation price", () => {
    render(<LoopCollateralTable rows={[{ ...rows[0]!, position: { ...position, liquidationPriceUsd: null } }]} />)

    expect(screen.getAllByText(/Liq\. —/).length).toBeGreaterThan(0)
  })

  it("masks amounts when the display preference hides them", () => {
    showDollarAmounts = false
    render(<LoopCollateralTable rows={rows} />)

    expect(screen.queryByText("$3.5K")).toBeNull()
    expect(screen.getAllByText(/••••/).length).toBeGreaterThan(0)
  })

  it("routes Manage to the loop market page", () => {
    push.mockClear()
    render(<LoopCollateralTable rows={rows} />)

    fireEvent.click(screen.getAllByRole("button", { name: "Manage" })[0]!)
    expect(push).toHaveBeenCalledWith("/loop/markets/eth-usdt--usdt", expect.anything())
  })
})
