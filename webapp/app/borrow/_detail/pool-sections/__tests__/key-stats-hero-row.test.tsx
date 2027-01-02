import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { KeyStatsHeroRow } from "../KeyStatisticsPanel"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const stats = [{ id: "borrowCapacity", label: "Borrow capacity", value: "$19.99M", tooltip: "The most this market lets borrowers draw." }]

/** Lays the tile out `column` wide, its whole name 100 px on one line and the help icon 16 px. */
function layOut(column: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const width = this.dataset.text ? 100 : this.className.includes("shrink-0") ? 16 : column
    return { width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  })
}

// Four tiles across at 1024 left "Borrow capacity" 116 px beside its help icon, and it wrapped to two lines.
describe("Key statistics figures", () => {
  it("name a figure by its short word where its column is too narrow", () => {
    layOut(116)
    render(<KeyStatsHeroRow stats={stats} />)
    expect(screen.getByText("Borrow cap")).toBeInTheDocument()
    expect(screen.queryByText("Borrow capacity")).toBeNull()
  })

  it("keep the whole name where it fits", () => {
    layOut(146)
    render(<KeyStatsHeroRow stats={stats} />)
    expect(screen.getByText("Borrow capacity")).toBeInTheDocument()
  })
})
