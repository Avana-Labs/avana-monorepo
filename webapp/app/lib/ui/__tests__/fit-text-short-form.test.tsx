import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LpAssetCell } from "@/app/portfolio-2/tabs/lp-table"

const FULL_PX = 124

function boxWidth(px: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px)
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(FULL_PX)
})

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
})
