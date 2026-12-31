import { cleanup, render, screen, } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  LoopCollateralTable,
  loopPositionActionHref,
  type DashboardLoopRow,
} from "@/app/dashboard/loop-collateral-table"
import type { LoopPositionLiveApy } from "@/app/dashboard/dashboard-tab-metrics"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { actionLinkState } from "@/app/lib/action-system/action-links"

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

  it("shows the projected liquidation price, tagged with the collateral token", () => {
    render(<LoopCollateralTable rows={rows} />)

    expect(screen.getAllByText(/\$2,100/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Liq\. .*\(ETH\)/).length).toBeGreaterThan(0)
    expect(screen.getByRole("columnheader", { name: /RISK/i })).toBeTruthy()
  })

  it("builds the action hrefs from the market, the position and the return page", () => {
    expect(loopPositionActionHref(rows[0]!, "deleverage", "/portfolio?tab=loop")).toBe("/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt?borrow=usdt&action=deleverage")
    expect(actionLinkState("/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt?borrow=usdt&action=deleverage")).toEqual({ market: "eth-usdt--usdt", position: "demo-wallet:eth-usdt", return: "/portfolio?tab=loop" })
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

    expect(screen.queryByText("$3.50K")).toBeNull()
    expect(screen.getAllByText(/••••/).length).toBeGreaterThan(0)
  })
})
