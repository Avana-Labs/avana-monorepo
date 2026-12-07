import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { buildHeroAreaGeometry, HeroAreaChart } from "../hero-area-chart"

const points = [
  { time: 1, value: 100, label: "10:00" },
  { time: 2, value: 108, label: "11:00" },
  { time: 3, value: 104, label: "12:00" },
]

afterEach(cleanup)

/** Hover the chart a quarter of the way in (the shell is mocked 300px wide). */
function hover(chart: HTMLElement) {
  vi.spyOn(chart, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 300,
    bottom: 240,
    width: 300,
    height: 240,
    toJSON: () => ({}),
  })
  fireEvent.pointerMove(chart, { clientX: 75 })
}

// P24 (3 Dec 2026): Portfolio 2's chart has no value axis, no dates and no value pill; the detail pages' charts keep
// all three. One shared chart, with the axes on by default.
describe("hero chart axes", () => {
  it("draws the value axis, the dates and the value pill by default, as the detail pages show them", () => {
    const onScrubChange = vi.fn()
    render(<HeroAreaChart data={points} activeRange="1D" onScrubChange={onScrubChange} />)
    expect(screen.getByTestId("hero-value-axis").querySelectorAll("text").length).toBeGreaterThan(0)
    expect(Array.from(screen.getByTestId("hero-date-axis").querySelectorAll("text")).map((text) => text.textContent)).toContain(
      "10:00",
    )
    hover(screen.getByTestId("hero-area-chart"))
    expect(screen.getByTestId("hero-scrub-y-pill")).toBeInTheDocument()
    expect(onScrubChange).toHaveBeenCalled()
  })

  it("without axes draws none of the three, and still reads out the hovered value", () => {
    const onScrubChange = vi.fn()
    const { container } = render(
      <HeroAreaChart data={points} activeRange="1D" onScrubChange={onScrubChange} showAxes={false} />,
    )
    expect(screen.queryByTestId("hero-value-axis")).toBeNull()
    expect(screen.queryByTestId("hero-date-axis")).toBeNull()
    expect(container.querySelectorAll("svg text")).toHaveLength(0)
    hover(screen.getByTestId("hero-area-chart"))
    expect(onScrubChange.mock.calls.at(-1)?.[0]).toMatchObject({ value: expect.any(Number) })
    expect(screen.queryByTestId("hero-scrub-y-pill")).toBeNull()
  })

  it("without axes runs the line to the right edge and keeps only room for its end dot at the bottom", () => {
    const withAxes = buildHeroAreaGeometry(points, 800, 240, "1D")
    const without = buildHeroAreaGeometry(points, 800, 240, "1D", undefined, undefined, undefined, false)
    // C35: the value labels plus the end dot's pulse; a phone (under 640px) keeps 68.
    expect(withAxes.right).toBe(78)
    expect(buildHeroAreaGeometry(points, 375, 240, "1D").right).toBe(68)
    expect(withAxes.bottom).toBe(34)
    expect(without.right).toBe(0)
    expect(without.bottom).toBe(8)
    expect(without.points.at(-1)?.x).toBe(800)
  })
})

// Portfolio: the line tabs and ranges sit over the chart's foot. The line keeps clear of them; its fill runs on to the
// bottom edge under them and fades out there.
describe("hero chart with controls over its foot", () => {
  it("keeps the line above the inset and runs the fill to the bottom edge", () => {
    const geometry = buildHeroAreaGeometry(points, 800, 272, "1D", undefined, undefined, undefined, false, 50)
    expect(geometry.bottom).toBe(50)
    expect(Math.max(...geometry.points.map((point) => point.y))).toBeLessThanOrEqual(272 - 50)
    expect(geometry.areaPath).toMatch(/L 800 272 L 0 272 Z$/)
  })

  it("fades the fill out to nothing at the bottom edge", () => {
    const { container } = render(<HeroAreaChart data={points} activeRange="1D" showAxes={false} footerInset={50} />)
    const stops = container.querySelectorAll('[id="heroAreaChartFill"] stop')
    expect(stops[stops.length - 1]?.getAttribute("stop-opacity")).toBe("0")
  })

  it("keeps the fill's faint foot without the inset", () => {
    const geometry = buildHeroAreaGeometry(points, 800, 240, "1D", undefined, undefined, undefined, false)
    expect(geometry.areaPath).toMatch(/L 800 232 L 0 232 Z$/)
    const { container } = render(<HeroAreaChart data={points} activeRange="1D" showAxes={false} />)
    const stops = container.querySelectorAll('[id="heroAreaChartFill"] stop')
    expect(stops[stops.length - 1]?.getAttribute("stop-opacity")).not.toBe("0")
  })
})

describe("hero chart axes on the pages", () => {
  const read = (file: string) => readFileSync(resolve(__dirname, "../../../..", file), "utf8")

  it("keeps them on every detail page's hero chart", () => {
    for (const hero of [
      "app/lend/_detail/market-sections/LendHero.tsx",
      "app/borrow/_detail/pool-sections/PoolHero.tsx",
      "app/borrow/_detail/asset-sections/AssetHero.tsx",
      "app/loop/_detail/market-sections/MarketHero.tsx",
    ]) {
      const source = read(hero)
      expect(source, hero).toContain("<MarketHeroChart")
      expect(source, hero).not.toContain("showAxes")
    }
  })

  it("turns them off on Portfolio 2's chart only", () => {
    expect(read("app/portfolio-2/portfolio-hero.tsx")).toContain("showAxes={false}")
  })
})

describe("MarketHeroChart", () => {
  it("passes its axes setting to the area chart, on by default", async () => {
    vi.resetModules()
    const seen: unknown[] = []
    vi.doMock("../hero-area-chart", () => ({
      HeroAreaChart: (props: { showAxes?: boolean }) => {
        seen.push(props.showAxes)
        return null
      },
    }))
    const { MarketHeroChart } = await import("../market-hero-chart")
    const feed = {
      headlineValue: "$1",
      headlineDelta: "0%",
      deltaTone: "positive" as const,
      valueFormat: "usd" as const,
      rangeData: { "1D": points, "1W": points, "1M": points, "3M": points, "1Y": points, All: points },
    }
    render(<MarketHeroChart feed={feed} />)
    await waitFor(() => expect(seen).toContain(true))
    cleanup()
    seen.length = 0
    render(<MarketHeroChart feed={feed} showAxes={false} />)
    await waitFor(() => expect(seen).toContain(false))
    vi.doUnmock("../hero-area-chart")
  })
})
