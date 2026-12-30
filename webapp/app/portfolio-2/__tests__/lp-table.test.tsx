import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ValueWithPnl } from "@/app/dashboard/dashboard-wallet-tab"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { fitLineScale } from "@/app/lib/ui/fit-line"
import { TABLE_HEADER_ROW_CLASS } from "@/app/lib/ui/type-scale"
import {
  ACCOUNT_TABLE_REFERENCE_PX,
  AccountFigure,
  AccountTable,
  AccountTableRow,
  accountTableLayout,
  type AccountTableColumn,
} from "../tabs/account-table"
import {
  LP_ACTION_PX,
  LpAssetCell,
  LpFigure,
  LpTable,
  LpTableRow,
  lpColumnWidths,
  type LpTableColumn,
} from "../tabs/lp-table"

afterEach(cleanup)

const LOOP_COLUMNS: LpTableColumn[] = [
  { id: "collateral", label: "Collateral", px: 130 },
  { id: "net", label: "Net APY", px: 76 },
  { id: "health", label: "Health", px: 80, wideOnly: true },
]

const POOL_COLUMNS: LpTableColumn[] = [
  { id: "ltv", label: "LTV / Risk", px: 104 },
  { id: "value", label: "Value", px: 110 },
]

function renderLoopTable() {
  return render(
    <LpTable columns={LOOP_COLUMNS} actionPx={LP_ACTION_PX.chipAndChevron}>
      {[0, 1].map((index) => (
        <LpTableRow
          key={index}
          index={index}
          asset={<LpAssetCell icon={null} pair="WETH / GHO" venue="Uniswap v4" detail="GHO debt" />}
          cells={[
            // An 8-figure collateral over an 8-figure debt.
            <LpFigure key="collateral" label="Collateral" value="$12,345,678.90" caption="Debt $10,851,234.97" />,
            <LpFigure key="net" label="Net APY" value="12.34%" caption={<span>at 3.42×</span>} />,
            <LpFigure key="health" label="Health" value="1.23" />,
          ]}
          card={<div />}
          toggleLabel="Show details"
        />
      ))}
    </LpTable>,
  )
}

describe("Portfolio LP table", () => {
  it("numbers its rows from 1 under the Tokens table's # and its thin header strip", () => {
    renderLoopTable()
    const table = screen.getByTestId("portfolio2-lp-table")
    const headerRow = table.querySelector("thead tr")!
    expect(headerRow.className).toBe(TABLE_HEADER_ROW_CLASS)
    expect(within(table).getAllByRole("columnheader")[0]!.textContent).toBe("#")
    const indexes = screen.getAllByTestId("portfolio2-lp-index").map((cell) => cell.textContent)
    expect(indexes).toEqual(["1", "2"])
    // The chevron still opens every card, but its 32px circle no longer makes the strip taller than 34px.
    expect(screen.getByTestId("portfolio2-lp-chevron").className).toContain("-my-1.5")
  })

  it("gives the # way from 1024 to 1279 only where the narrower row has no room for it", () => {
    // Loop's columns and a ⋯ menu leave the pair too little room beside a # there; the wallet's pools do not.
    expect(lpColumnWidths(LOOP_COLUMNS, LP_ACTION_PX.chipAndChevron).indexAtLg).toBe(false)
    expect(lpColumnWidths(POOL_COLUMNS, LP_ACTION_PX.chip).indexAtLg).toBe(true)
    renderLoopTable()
    expect(screen.getAllByTestId("portfolio2-lp-index")[0]!.className).toContain("lg:max-xl:hidden")
  })

  it("holds 8-figure figures and captions whole: drawn smaller, never cut", () => {
    renderLoopTable()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    const value = within(row).getByText("$12,345,678.90")
    expect(value.getAttribute("data-full")).toBe("$12,345,678.90")
    const caption = within(row).getByText("Debt $10,851,234.97")
    // A plain caption fits itself as a figure does (FitFigure), a live or coloured one as a whole line.
    expect(caption.getAttribute("data-full")).toBe("Debt $10,851,234.97")
    expect(within(row).getByText("at 3.42×").closest("[data-fit-line]")).toBeTruthy()
    const asset = within(row).getByTestId("portfolio2-lp-asset")
    expect([...row.querySelectorAll(".truncate")].filter((cell) => !asset.contains(cell))).toEqual([])
  })

  it("keeps a pool's kind line whole: where its fee does not fit, it reads its kind alone", () => {
    render(<LpAssetCell icon={null} pair="WETH / USDC" venue="Aerodrome" detail="Slipstream · 0.05%" />)
    const asset = screen.getByTestId("portfolio2-lp-asset")
    // FitText draws the whole line where it fits and "Slipstream" where it does not; its ruler holds the full text.
    expect(asset.querySelector("[data-text='Slipstream · 0.05%']")).toBeTruthy()
  })
})

describe("Portfolio account table", () => {
  const columns: AccountTableColumn[] = [
    { id: "supplied", label: "Deposited", kind: "metric", showFrom: "phone" },
    { id: "earned", label: "Earned", kind: "metric", showFrom: "sm" },
  ]

  it("holds an 8-figure token amount and its captions whole", () => {
    render(
      <AccountTable columns={columns}>
        <AccountTableRow
          icon={null}
          title="Coinbase Staked ETH"
          subtitle="cbETH"
          cells={[
            <AccountFigure key="supplied" value="12,345,678.90 USDC" caption="$12,345,678.90" />,
            <AccountFigure key="earned" value={<span>$1,234,567.89</span>} caption={<span>▲ +$1,234,567.89 · 12.34%</span>} />,
          ]}
        />
      </AccountTable>,
    )
    const row = screen.getByTestId("portfolio2-account-row")
    expect(within(row).getByText("12,345,678.90 USDC").getAttribute("data-full")).toBe("12,345,678.90 USDC")
    const caption = within(row).getByText("$12,345,678.90")
    expect(caption.getAttribute("data-full")).toBe("$12,345,678.90")
    expect(caption.closest(".truncate")).toBeNull()
    expect(within(row).getByText("$1,234,567.89").closest("[data-fit-line]")).toBeTruthy()
    expect(within(row).getByText("▲ +$1,234,567.89 · 12.34%").closest("[data-fit-line]")).toBeTruthy()
  })
})

describe("Portfolio account table widths at 1280 and up", () => {
  const px = (layout: ReturnType<typeof accountTableLayout>, index: number) =>
    (Number.parseFloat(layout.widths[index]!) / 100) * layout.minWidth

  it("keeps Earn's longest names and token amounts whole beside its Withdraw button", () => {
    const earn = accountTableLayout(["metric", "compact", "metric"])
    expect(earn.minWidth).toBeLessThanOrEqual(ACCOUNT_TABLE_REFERENCE_PX)
    // "Coinbase Staked ETH" (145px at 15px) beside its 32px icon, a 12px gap and 32px of padding.
    expect(px(earn, 1)).toBeGreaterThanOrEqual(221)
    // "52.22K frxUSD" (98px) and its 32px of padding.
    expect(px(earn, 2)).toBeGreaterThanOrEqual(131)
  })

  it("gives the Tokens table's Balance room for 25,000.00 at full size", () => {
    const tokens = accountTableLayout(["compact", "rate", "metricWide"], { assetTakesSpare: true })
    // "25,000.00" is 70px at 15px, with 32px of padding.
    expect(px(tokens, 3)).toBeGreaterThanOrEqual(102)
    expect(px(tokens, 1)).toBeGreaterThanOrEqual(221)
  })
})

describe("a wallet row's value over its change", () => {
  it("holds an 8-figure value and change line whole: drawn smaller, never cut", () => {
    // 12,345,678.90 USDC bought at $0.90: a $1,234,567.89 gain.
    const row = { assetId: "usdc", symbol: "USDC", amount: 12_345_678.9, valueUsd: 12_345_678.9 } as DashboardWalletBalanceRow
    const exact = (usd: number) => `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    render(<ValueWithPnl row={row} priceUsdAtClaim={0.9} exact={exact} showBalance />)
    expect(screen.getByText("$12,345,678.90").getAttribute("data-full")).toBe("$12,345,678.90")
    const change = screen.getByText(/▲/)
    expect(change.closest("[data-fit-line]")).toBeTruthy()
    expect(change.className).not.toContain("truncate")
  })
})

describe("fitLineScale", () => {
  it("keeps a line whole where it fits, then takes FitFigure's steps, then just enough", () => {
    expect(fitLineScale(100, 120)).toBe(1)
    expect(fitLineScale(100, 90)).toBe(0.85)
    expect(fitLineScale(100, 80)).toBe(0.75)
    expect(fitLineScale(100, 50)).toBe(0.5)
  })
})
