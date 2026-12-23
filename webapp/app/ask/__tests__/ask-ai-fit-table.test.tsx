import { act, cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AskAIFinancialResultCard, type AskAIFinancialResult } from "../components/ask-ai-financial-result-card"
import { ASK_AI_NAME_MIN_PX } from "../components/ask-ai-fit-table"
import { AskAIMarkdown } from "../components/ask-ai-markdown"

// jsdom lays nothing out: the card's box width, the full table's width and its name column's width are set here.
const layout = vi.hoisted(() => ({ box: 0, table: 0, name: 0 }))

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "ask-ai-fit-table" ? layout.box : 0
  })
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.tagName === "TABLE" ? layout.table : 0
  })
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const width = this.tagName === "TH" ? layout.name : 0
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.assign(layout, { box: 0, table: 0, name: 0 })
})

const STRESS: AskAIFinancialResult = {
  kind: "position_risk",
  title: "Stress test · ETH -20%",
  metrics: [],
  columns: ["Position", "Health factor", "Collateral", "Liquidation at"],
  rows: [
    {
      id: "stress-0",
      icons: ["weETH", "ETH"],
      cells: ["Curve Correlated LPs · weETH / ETH", "1.52 → 1.21", "$12.4K → $9.9K", "ETH −34%"],
    },
  ],
}

const headers = () => screen.getAllByRole("columnheader").map((header) => header.textContent)

describe("Ask AI card table (A4)", () => {
  it("keeps every column while they fit beside the name, with no sideways scroll", () => {
    // 1440: a 700 px card, the figures needing 400 px of it.
    Object.assign(layout, { box: 700, table: 700, name: 300 })
    render(<AskAIFinancialResultCard result={STRESS} />)

    expect(headers()).toEqual(["Position", "Health factor", "Collateral", "Liquidation at"])
    const box = screen.getByTestId("ask-ai-fit-table")
    expect(box).toHaveClass("overflow-hidden")
    expect(box.className).not.toMatch(/overflow-x-auto/)
    expect(box).not.toHaveAttribute("data-one-figure")
  })

  it("drops to the name and one figure, picked from the header's menu, when the columns don't fit", () => {
    // 375: a 291 px box for a table that needs 753 px.
    Object.assign(layout, { box: 291, table: 753, name: 100 })
    render(<AskAIFinancialResultCard result={STRESS} />)

    const box = screen.getByTestId("ask-ai-fit-table")
    expect(box).toHaveAttribute("data-one-figure")
    expect(headers()).toEqual(["Position", "Health factor"])
    expect(screen.getByTestId("ask-ai-figure-menu")).toHaveAccessibleName("Figure shown")
    const row = screen.getByTestId("ask-ai-result-row")
    expect(within(row).getAllByRole("cell")).toHaveLength(2)
    expect(within(row).getByText("1.52 → 1.21")).toBeInTheDocument()
    expect(within(row).queryByText("$12.4K → $9.9K")).not.toBeInTheDocument()
  })

  it("cuts a long name to one line with an ellipsis, its full name on hover, and never breaks a figure", () => {
    Object.assign(layout, { box: 291, table: 753, name: 100 })
    render(<AskAIFinancialResultCard result={STRESS} />)

    const name = screen.getByText("Curve Correlated LPs · weETH / ETH")
    expect(name).toHaveClass("truncate")
    expect(name).toHaveAttribute("title", "Curve Correlated LPs · weETH / ETH")
    expect(name.closest("td")).toHaveClass("max-w-0")
    expect(screen.getByText("1.52 → 1.21").closest("td")).toHaveClass("whitespace-nowrap")
  })

  it("opens a holdings list on its Value column", () => {
    Object.assign(layout, { box: 326, table: 641, name: 90 })
    render(
      <AskAIFinancialResultCard
        result={{
          kind: "portfolio",
          title: "Your Sandbox portfolio",
          metrics: [],
          columns: ["Position", "Type", "Value"],
          rows: [{ id: "p0", cells: ["USDC", "Lend", "$1,000.00"] }],
        }}
      />,
    )
    expect(headers()).toEqual(["Position", "Value"])
    expect(screen.getByText("$1,000.00")).toBeInTheDocument()
  })

  it("names the venue in a one-figure row when rows differ only by Spoke, and keeps it out of the menu (22 Dec QA)", () => {
    const spokes: AskAIFinancialResult = {
      kind: "market",
      title: "Market results",
      metrics: [],
      columns: ["Market", "Rate", "Borrowed", "Draw cap", "Venue"],
      rows: [
        { id: "m0", cells: ["USDC", "4.69% borrow", "$4.97M", "$7.16M", "Blue-chip Spoke"] },
        { id: "m1", cells: ["USDC", "4.69% borrow", "$1.20M", "$3.00M", "Stable Spoke"] },
      ],
    }
    Object.assign(layout, { box: 291, table: 753, name: 100 })
    render(<AskAIFinancialResultCard result={spokes} />)
    const names = screen.getAllByTestId("ask-ai-result-row").map((row) => within(row).getAllByRole("cell")[0]!.textContent)
    // The venue on a second line of its own (22 Dec review: "GHO · Aerodrom…" three times at 375), each line cut alone.
    expect(names).toEqual(["USDCBlue-chip Spoke", "USDCStable Spoke"])
    expect(screen.getByText("Stable Spoke")).toHaveClass("truncate")
    expect(screen.getAllByText("USDC")[0]).toHaveClass("truncate")
    cleanup()
    // The full table keeps the plain name and its own Venue column.
    Object.assign(layout, { box: 900, table: 700, name: 300 })
    render(<AskAIFinancialResultCard result={spokes} />)
    expect(headers()).toContain("Venue")
    expect(screen.getAllByText("USDC")).toHaveLength(2)
  })

  it("goes back to every column once the box is wide enough again", () => {
    const resized: Array<() => void> = []
    const original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    Object.assign(layout, { box: 291, table: 753, name: 100 })
    render(<AskAIFinancialResultCard result={STRESS} />)
    expect(headers()).toHaveLength(2)
    // One pixel short of what the full table needs (its figures, 753 - 100, and the name's minimum) stays at one figure.
    layout.box = 753 - 100 + ASK_AI_NAME_MIN_PX - 1
    act(() => resized.forEach((callback) => callback()))
    expect(headers()).toHaveLength(2)
    layout.box = 753 - 100 + ASK_AI_NAME_MIN_PX
    act(() => resized.forEach((callback) => callback()))
    expect(headers()).toHaveLength(4)
    globalThis.ResizeObserver = original
  })
})

// 23 Dec review: an answer's own markdown table measured 510 px in a 375 px phone, its last columns off screen.
describe("a table written in the answer's text", () => {
  const TEXT = [
    "Here are the rates:",
    "",
    "| Market | Borrow APY | Deposit APY | TVL |",
    "| --- | --- | --- | --- |",
    "| **Uniswap v3 Blue-Chip** · WBTC | 3.63% | 2.10% | $7.16M |",
    "| Uniswap v2 · USDC | 5.10% | 2.42% | $20.27M |",
  ].join("\n")

  it("is the cards' own fitting table, every column shown where they fit", () => {
    Object.assign(layout, { box: 900, table: 600, name: 200 })
    render(<AskAIMarkdown text={TEXT} />)
    const table = screen.getByTestId("ask-ai-fit-table")
    expect(table).not.toHaveAttribute("data-one-figure")
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Market", "Borrow APY", "Deposit APY", "TVL"])
    expect(within(table).getByText("Uniswap v3 Blue-Chip · WBTC")).toBeInTheDocument()
    expect(within(table).getByText("$20.27M")).toBeInTheDocument()
  })

  it("drops to the name and one figure picked from the header on a phone", () => {
    Object.assign(layout, { box: 343, table: 510, name: 160 })
    render(<AskAIMarkdown text={TEXT} />)
    const table = screen.getByTestId("ask-ai-fit-table")
    expect(table).toHaveAttribute("data-one-figure")
    expect(within(table).getAllByRole("columnheader")).toHaveLength(2)
    expect(screen.getByTestId("ask-ai-figure-menu")).toBeInTheDocument()
    expect(within(table).getByText("3.63%")).toBeInTheDocument()
    expect(within(table).queryByText("$7.16M")).not.toBeInTheDocument()
  })
})
