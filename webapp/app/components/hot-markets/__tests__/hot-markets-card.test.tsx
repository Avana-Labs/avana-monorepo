import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { HERO_CHART_FILL_OPACITY, HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import type { HotMarket } from "../hot-markets-model"

const state = vi.hoisted(() => ({
  result: { markets: [] as HotMarket[], loading: false },
  fail: false,
}))
vi.mock("../use-hot-markets", () => ({
  useHotMarkets: () => {
    if (state.fail) throw new Error("query failed")
    return state.result
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { HotMarketsCard } from "../hot-markets-card"

const market = (id: string, apyPct: number): HotMarket => ({
  id,
  product: "lend",
  name: id.toUpperCase(),
  apyPct,
  tvlUsd: 1_000_000,
  active: true,
  iconSymbols: [id.toUpperCase()],
  series: [apyPct, apyPct],
  href: `/lend/markets/${id}`,
  changePct: null,
})

afterEach(() => {
  cleanup()
  state.result = { markets: [], loading: false }
  state.fail = false
})

describe("HotMarketsCard on Portfolio 2's rail", () => {
  // P34b: four rows, placeholders included.
  it("holds four rows' space while the markets load, so the rail does not move when they arrive", () => {
    state.result = { markets: [], loading: true }
    render(<HotMarketsCard />)
    const card = screen.getByTestId("hot-markets")
    expect(card).toHaveAttribute("aria-busy", "true")
    expect(card.querySelectorAll("li")).toHaveLength(4)
    // V27: the title alone, with no "Top 4 by APY" beside it.
    expect(screen.queryByText("Top 4 by APY")).toBeNull()
    // Each placeholder holds the name's and the caption's lines.
    expect(card.querySelector("li > div > div:nth-child(2)")?.children).toHaveLength(2)
    expect(screen.queryByText("No markets to show yet.")).toBeNull()
  })

  it("lists the ranked markets in one column, each linking to its market", () => {
    state.result = { markets: [market("usdc", 5.22), market("gho", 4.1)], loading: false }
    render(<HotMarketsCard />)
    const list = within(screen.getByTestId("hot-markets")).getByRole("list")
    expect(within(list).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/lend/markets/usdc",
      "/lend/markets/gho",
    ])
    expect(within(list).getByText("5.22%")).toBeInTheDocument()
  })

  // V27: icon, name over its caption, the trend in the middle, then the APY in brand cyan over its change.
  it("gives every row its icon, its trend and its APY over the change, green up and red down", () => {
    state.result = {
      markets: [
        { ...market("usdc", 5.22), changePct: 0.11 },
        { ...market("gho", 4.1), changePct: -0.25 },
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const [up, down] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    // The token icon: its logo, or the letter avatar of a token without one.
    expect(within(up!).queryByAltText("USDC") ?? within(up!).queryByText("U")).not.toBeNull()
    expect(up!.querySelector("[data-hot-market-apy]")?.className).toContain("text-brand")
    const rise = up!.querySelector("[data-hot-market-change]")!
    expect(rise.textContent).toBe("\u25B2 0.11%")
    expect(rise.className).toContain("text-success")
    const fall = down!.querySelector("[data-hot-market-change]")!
    expect(fall.textContent).toBe("\u25BC 0.25%")
    expect(fall.className).toContain("text-danger")
  })

  // V27: each trend is the detail pages' chart in small: its line over the soft fill fading downward, in the trend's
  // tone, with no axes and nothing to point at.
  it("draws each trend as the detail chart's line over its fading fill, in the trend's tone, with no tooltip", () => {
    state.result = {
      markets: [
        { ...market("usdc", 5.22), series: [4, 4.5, 5.22], changePct: 1.22 },
        { ...market("gho", 4.1), series: [5, 4.5, 4.1], changePct: -0.9 },
      ],
      loading: false,
    }
    render(<HotMarketsCard rowSize="large" />)
    const [up, down] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    for (const [row, tone] of [
      [up!, HERO_CHART_TONES.positive],
      [down!, HERO_CHART_TONES.negative],
    ] as const) {
      const trend = row.querySelector("[data-hot-market-trend]")!
      const stops = Array.from(trend.querySelectorAll("stop"))
      expect(stops.map((stop) => stop.getAttribute("stop-color"))).toEqual([tone.fill, tone.fill])
      expect(stops.map((stop) => Number(stop.getAttribute("stop-opacity")))).toEqual([
        HERO_CHART_FILL_OPACITY.top,
        HERO_CHART_FILL_OPACITY.bottom,
      ])
      const [area, line] = Array.from(trend.querySelectorAll("path"))
      const gradientId = trend.querySelector("stop")!.parentElement!.getAttribute("id")
      expect(area!.getAttribute("fill")).toBe(`url(#${gradientId})`)
      expect(area!.getAttribute("d")).toMatch(/Z$/)
      expect(line!.getAttribute("stroke")).toBe(tone.stroke)
      expect(line!.getAttribute("fill")).toBe("none")
      fireEvent.pointerMove(trend, { clientX: 10, pointerType: "mouse" })
      expect(screen.queryByRole("tooltip")).toBeNull()
    }
    // Each row's gradient is its own.
    const ids = Array.from(screen.getByTestId("hot-markets").querySelectorAll("stop")).map((stop) => stop.parentElement!.id)
    expect(new Set(ids).size).toBe(ids.length / 2)
  })

  // P17 (browser check of 6d966d9): rows read "WBTC/USDT · US…" and "WETH / USDT … Uniswap v3 Blue-…". P34b adds one
  // muted caption under the name; the name stays alone on its line.
  it("keeps each name alone on its line over its caption, with nothing cut by an ellipsis", () => {
    state.result = {
      markets: [
        { ...market("pool", 14.2), product: "borrow", name: "WETH/USDT", iconSymbols: ["WETH", "USDT"] },
        market("usdc", 5.22),
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const card = screen.getByTestId("hot-markets")
    const rows = within(card).getAllByRole("link")
    expect(rows.map((row) => row.querySelector("[data-hot-market-name]")?.textContent)).toEqual(["WETH/USDT", "USDC"])
    for (const row of rows) {
      // Icon, name over its caption, trend and APY, side by side: nothing else in the row.
      const name = row.querySelector("[data-hot-market-name]")?.textContent ?? ""
      const caption = row.querySelector("[data-hot-market-caption]")?.textContent ?? ""
      expect(caption).not.toBe("")
      expect(row.textContent).toBe(`${name}${caption}${row.lastElementChild?.textContent ?? ""}`)
    }
    expect(card.querySelectorAll(".truncate, .text-ellipsis, .line-clamp-1")).toHaveLength(0)
  })

  // M34: one small muted label on the card while a row shows its preview; each row keeps to one line (P17).
  it("labels the card Preview while a row shows its preview, and not otherwise", () => {
    state.result = {
      markets: [
        { ...market("pool", 29.6), product: "borrow", name: "WETH/USDC", iconSymbols: ["WETH", "USDC"], preview: true },
        market("usdc", 5.22),
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const card = screen.getByTestId("hot-markets")
    expect(card.querySelector("[data-preview-label]")?.textContent).toBe("Preview")
    const rows = within(card).getAllByRole("link")
    expect(rows.map((row) => row.getAttribute("data-preview"))).toEqual(["true", null])
    expect(rows[0]?.querySelector("[data-hot-market-name]")?.textContent).toBe("WETH/USDC")
    cleanup()

    state.result = { markets: [market("usdc", 5.22)], loading: false }
    render(<HotMarketsCard />)
    expect(screen.getByTestId("hot-markets").querySelector("[data-preview-label]")).toBeNull()
  })

  it("shows no change line for a change that rounds to 0.00%", () => {
    state.result = { markets: [{ ...market("usdc", 5.22), changePct: 0 }, { ...market("gho", 4), changePct: 0.4 }], loading: false }
    render(<HotMarketsCard />)
    const rows = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(rows.map((row) => row.querySelector("[data-hot-market-change]") !== null)).toEqual([false, true])
  })

  // P31: Portfolio's rail asks for large rows beside its compact chart, one step up each: the market tables' 72px rows
  // and 36px icons, a pair's icons overlapping by the same 16px. Without the prop the card keeps 64px rows, 32px icons.
  it("steps its rows and icons up one when asked for large rows, loading or loaded, and keeps them otherwise", () => {
    const classes = (element: Element | null | undefined) => element?.getAttribute("class")?.split(/\s+/) ?? []
    state.result = {
      markets: [
        { ...market("pool", 14.2), product: "borrow", name: "WETH/USDT", iconSymbols: ["WETH", "USDT"] },
        market("usdc", 5.22),
      ],
      loading: false,
    }
    render(<HotMarketsCard rowSize="large" />)
    const [pair, single] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(classes(pair)).toContain("h-[72px]")
    expect(classes(pair?.firstElementChild)).toEqual(expect.arrayContaining(["h-9", "w-14"]))
    expect(classes(pair?.firstElementChild?.lastElementChild)).toEqual(expect.arrayContaining(["left-5", "size-9"]))
    expect(classes(single?.firstElementChild)).toContain("size-9")
    cleanup()

    render(<HotMarketsCard />)
    const [defaultPair, defaultSingle] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(classes(defaultPair)).toContain("h-16")
    expect(classes(defaultPair?.firstElementChild)).toEqual(expect.arrayContaining(["h-8", "w-12"]))
    expect(classes(defaultPair?.firstElementChild?.lastElementChild)).toEqual(expect.arrayContaining(["left-4", "size-8"]))
    expect(classes(defaultSingle?.firstElementChild)).toContain("size-8")
    cleanup()

    // The placeholders hold the large rows' height, so the rail does not move when the markets arrive.
    state.result = { markets: [], loading: true }
    render(<HotMarketsCard rowSize="large" />)
    const placeholder = screen.getByTestId("hot-markets").querySelector("li > div")
    expect(classes(placeholder)).toContain("h-[72px]")
    expect(classes(placeholder?.firstElementChild)).toContain("size-9")
  })

  // P34b: a second figure under each name: a token's price (Lend, Umbrella), a pair's deposits (Borrow pool, Loop).
  it("captions a token market with its price and a pool or Loop with its deposits", () => {
    state.result = {
      markets: [
        { ...market("loop", 18.6), product: "loop", name: "WETH/USDC", iconSymbols: ["WETH", "USDC"], tvlUsd: 3e6 },
        { ...market("pool", 14.2), product: "borrow", name: "WBTC/USDC", iconSymbols: ["WBTC", "USDC"], tvlUsd: 2.5e6 },
        { ...market("gho", 7.8), product: "umbrella", name: "GHO", priceUsd: 0.999 },
        { ...market("weth", 5.22), name: "WETH", priceUsd: 3_000 },
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const captions = [...screen.getByTestId("hot-markets").querySelectorAll("[data-hot-market-caption]")]
    expect(captions.map((caption) => caption.getAttribute("data-hot-market-caption"))).toEqual([
      "deposits",
      "deposits",
      "stake",
      "price",
    ])
    expect(captions[2]?.textContent).toBe("Staking reward")
    expect(captions[0]?.textContent).toMatch(/^\$3(\.0+)?M deposits$/)
    expect(captions[1]?.textContent).toMatch(/^\$2\.50?M deposits$/)
    expect(captions[3]?.textContent).toMatch(/^\$3,000(\.00)?$/)
  })

  // V27: a flat section, its title in the rail's gray, with no card around it.
  // UX22 (Josue, 5 Dec): titled as For you is, in the foreground colour.
  it("is a flat section: a section title over its rows, with no card or border around it", () => {
    state.result = { markets: [market("usdc", 5.22)], loading: false }
    render(<HotMarketsCard rowSize="large" />)
    const section = screen.getByTestId("hot-markets")
    expect(section.className).not.toMatch(/rounded-radius-card|(^|\s)border(\s|$)/)
    const title = screen.getByRole("heading", { name: "Hot markets" })
    expect(title.className).toContain("text-foreground")
    expect(title.className).toContain("font-normal")
    expect(title.className).toContain("md:text-[18px]") // C22: the section title, a notch over its rows
  })

  // 21 Dec (Josue): on Portfolio's rail the section is its own gray panel, its title inside, each row a white tile.
  it("draws Portfolio's panel: a gray panel around its title, each row a rounded tile, loading or not", () => {
    for (const loading of [true, false]) {
      state.result = { markets: [market("usdc", 5.22)], loading }
      render(<HotMarketsCard rowSize="large" surface="panel" />)
      const section = screen.getByTestId("hot-markets")
      expect(section.className.split(" ")).toEqual(expect.arrayContaining(["bg-card", "rounded-radius-lg", "p-3.5"]))
      expect(section.contains(screen.getByRole("heading", { name: "Hot markets" }))).toBe(true)
      const list = section.querySelector("ul")!
      expect(list.className).not.toContain("divide-y")
      const row = list.querySelector("li > *")!
      expect(row.className.split(" ")).toEqual(
        expect.arrayContaining(["h-16", "rounded-[10px]", "bg-background", "dark:bg-surface-raised"]),
      )
      cleanup()
    }
  })

  it("shows its empty state, not a broken page, when a read fails", () => {
    state.fail = true
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    render(<HotMarketsCard />)
    expect(screen.getByText("No markets to show yet.")).toBeInTheDocument()
  })
})
