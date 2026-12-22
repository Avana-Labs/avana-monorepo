import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { OptionalSectionBoundary } from "../lend-analytics-stack"

function Broken(): never {
  throw new Error("[CONVEX Q(hubAssets:allocationBySlug)] Server Error")
}

describe("OptionalSectionBoundary", () => {
  it("hides a section whose query fails and leaves the rest of the Earn page in place", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    render(
      <div>
        <OptionalSectionBoundary>
          <Broken />
        </OptionalSectionBoundary>
        <p>Transactions</p>
      </div>,
    )
    expect(screen.getByText("Transactions")).toBeInTheDocument()
    expect(screen.queryByText(/Something went wrong/)).toBeNull()
    spy.mockRestore()
    warn.mockRestore()
  })

  it("renders its section when nothing fails", () => {
    render(
      <OptionalSectionBoundary>
        <p>Spoke distribution</p>
      </OptionalSectionBoundary>,
    )
    expect(screen.getByText("Spoke distribution")).toBeInTheDocument()
  })
})
