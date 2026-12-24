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
  href: `/earn/assets/${id}`,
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
      "/earn/assets/usdc",
      "/earn/assets/gho",
    ])
    expect(within(list).getByText("5.22%")).toBeInTheDocument()
  })

  // V27: icon, name over its caption, the trend in the middle, then the APY in black (24 Dec) over its change.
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
    expect(up!.querySelector("[data-hot-market-apy]")?.className).toContain("text-foreground")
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
    // A name or caption too long for the rail ends in an ellipsis rather than clip the rate beside it (23 Dec review,
    // DE "34,8…"): names truncate to one line (Josue, 22 Dec).
  })

  // S7-20
  it("never says Preview", () => {
    state.result = {
      markets: [{ ...market("pool", 29.6), product: "borrow", name: "WETH/USDC", iconSymbols: ["WETH", "USDC"], fixture: true }, market("usdc", 5.22)],
      loading: false,
    }
    render(<HotMarketsCard />)
    expect(screen.getByTestId("hot-markets").textContent).not.toMatch(/preview/i)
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
  // R5#17, R3#9: each caption first names the rate the row shows, and a pool's TVL reads as what is pledged.
  it("captions each row with its kind of rate, a token market with its price and a pool or Loop with its deposits", () => {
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
    expect(captions[2]?.textContent).toBe("Reward APY")
    expect(captions[0]?.textContent).toMatch(/^Net APY · \$3(\.0+)?M deposits$/)
    expect(captions[1]?.textContent).toMatch(/^Fee APY · Pledged \$2\.50?M$/)
    expect(captions[3]?.textContent).toMatch(/^Deposit APY · \$3,000(\.00)?$/)
  })

  // Owner's rule: Earn's premium is shown like Borrow's. The rail read "USDG 2.78%" with no "+X%" while For you's
  // card and the Earn list showed it: a Lend row's caption now carries it, green, beside its rate's label.
  it("shows a Lend row's base APY with the green risk premium beside its label, the row's height unchanged", () => {
    state.result = {
      markets: [
        { ...market("usdg", 2.78), name: "USDG", priceUsd: 1, premiumPct: 0.42 },
        { ...market("usdc", 4.06), name: "USDC", priceUsd: 1 },
      ],
      loading: false,
    }
    render(<HotMarketsCard rowSize="large" />)
    const [premiumRow, plainRow] = [...screen.getByTestId("hot-markets").querySelectorAll("a")]
    expect(premiumRow?.querySelector("[data-hot-market-apy]")?.textContent).toBe("2.78%")
    const premium = premiumRow?.querySelector("[data-hot-market-caption] [data-testid='risk-premium-label']")
    expect(premium?.textContent).toBe("+0.42%")
    expect(premium?.className).toContain("text-success")
    expect(premiumRow?.querySelector("[data-hot-market-caption]")?.textContent).toMatch(/^Deposit APY\+0\.42% · \$1(\.00)?$/)
    // One caption line, in the same fixed-height row as before.
    expect(premiumRow?.getAttribute("class")).toContain("h-[72px]")
    expect(plainRow?.querySelector("[data-testid='risk-premium-label']")).toBeNull()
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

  // 23 Dec (Josue): on a phone a small title with Loop Featured's arrows sits over the rows and they go one at a time,
  // as For you's cards do; from md the arrows go and the rows stack in the gray panel as before.
  it("gives the title phone-only arrows over one row at a time, loading or not, and stacks the rows from md", () => {
    const classes = (element: Element | null | undefined) => element?.getAttribute("class")?.split(/\s+/) ?? []
    for (const loading of [true, false]) {
      state.result = loading
        ? { markets: [], loading: true }
        : { markets: [market("usdc", 5.22), market("gho", 4.1), market("weth", 3.2), market("dai", 2.1)], loading: false }
      render(<HotMarketsCard rowSize="large" panel />)
      const header = screen.getByTestId("hot-markets-header")
      expect(classes(header)).toEqual(expect.arrayContaining(["h-10", "justify-between", "max-md:mb-5"]))
      expect(screen.getByRole("heading", { level: 2, name: "Hot markets" }).parentElement).toBe(header)
      const previous = screen.getByRole("button", { name: "Previous card" })
      expect(previous).toBeDisabled()
      expect(screen.getByRole("button", { name: "Next card" })).toBeInTheDocument()
      expect(classes(previous.closest("[data-testid='hot-markets-header'] > div"))).toContain("md:hidden")

      // The gray panel holds the scroller: phones scroll it a row at a time, from md it does nothing.
      expect(classes(screen.getByTestId("hot-markets-panel"))).toEqual(
        expect.arrayContaining(["overflow-hidden", "rounded-radius-lg", "bg-card"]),
      )
      const scroller = screen.getByTestId("hot-markets-scroller")
      expect(classes(scroller)).toEqual(
        expect.arrayContaining(["max-md:overflow-x-auto", "max-md:snap-x", "max-md:snap-mandatory"]),
      )
      expect(classes(scroller).filter((name) => !name.startsWith("max-md:"))).toEqual([])
      expect(classes(scroller.querySelector("ul"))).toEqual(
        expect.arrayContaining(["flex", "gap-3", "md:block", "md:divide-y", "md:divide-border"]),
      )
      const slots = scroller.querySelectorAll("li")
      expect(slots).toHaveLength(4)
      for (const slot of slots) {
        expect(classes(slot)).toEqual(expect.arrayContaining(["w-full", "shrink-0", "snap-start", "snap-always"]))
      }
      cleanup()
    }
  })

  it("draws no arrows when there are no markets to move through", () => {
    state.result = { markets: [], loading: false }
    render(<HotMarketsCard panel />)
    expect(screen.getByText("No markets to show yet.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Next card" })).toBeNull()
    expect(screen.getByRole("heading", { level: 2, name: "Hot markets" })).toBeInTheDocument()
  })

  it("shows its empty state, not a broken page, when a read fails", () => {
    state.fail = true
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    render(<HotMarketsCard />)
    expect(screen.getByText("No markets to show yet.")).toBeInTheDocument()
  })
})
