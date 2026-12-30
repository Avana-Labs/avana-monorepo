import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LpAssetCell } from "@/app/portfolio-2/tabs/lp-table"

const FULL_PX = 124

/** The line's box `px` wide, and the full text (its ruler, which carries `data-text`) `fullPx`, in fractional pixels. */
function boxWidth(px: number, fullPx = FULL_PX) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const width = this.hasAttribute("data-text") ? fullPx : px
    return { width, height: 18, top: 0, left: 0, right: width, bottom: 18, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const cell = <LpAssetCell icon={null} pair="WBTC / USDC" venue="Uniswap v4" detail="Blue-chip · GHO debt" detailShort="GHO debt" />

describe("a loop row's second line", () => {
  it("reads whole where it fits", () => {
    boxWidth(160)
    render(cell)
    expect(screen.getByText("Blue-chip · GHO debt")).toBeInTheDocument()
  })

  it("reads what the loop borrows, uncut, where the kind does not fit beside it", () => {
    boxWidth(112)
    render(cell)
    expect(screen.queryByText("Blue-chip · GHO debt")).toBeNull()
    expect(screen.getByText("GHO debt")).toBeInTheDocument()
    expect(screen.getByTitle("Blue-chip · GHO debt")).toBeInTheDocument()
  })

  // Whole pixels read a text 0.4px too wide as fitting, and the box then cut it ("Blue-chip · GHO de…").
  it("reads what the loop borrows where the whole line is a fraction of a pixel too wide", () => {
    boxWidth(124, 124.4)
    render(cell)
    expect(screen.queryByText("Blue-chip · GHO debt")).toBeNull()
    expect(screen.getByText("GHO debt")).toBeInTheDocument()
  })
})
