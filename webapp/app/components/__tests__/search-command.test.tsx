import { renderToString } from "react-dom/server"
import { SearchTrigger } from "../search-trigger"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const prefetch = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, prefetch }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

vi.mock("@/app/lib/page-loading", () => ({
  triggerPageLoading: vi.fn(),
}))

import { SearchCommand } from "@/app/components/search-command"

describe("SearchCommand keyboard navigation", () => {
  beforeEach(() => {
    class LoadedImage {
      complete = false
      onerror: (() => void) | null = null
      onload: (() => void) | null = null

      decode() {
        return Promise.resolve()
      }

      set src(_value: string) {
        this.complete = true
        queueMicrotask(() => this.onload?.())
      }
    }

    vi.stubGlobal("Image", LoadedImage)
  })

  afterEach(() => {
    cleanup()
    push.mockReset()
    prefetch.mockReset()
    vi.unstubAllGlobals()
  })

  it("keeps the server-rendered search trigger disabled until hydration", () => {
    const html = renderToString(<SearchTrigger iconOnly />)
    expect(html).toContain('disabled=""')
    render(<SearchTrigger iconOnly />)
    expect(screen.getByRole("button", { name: "Explore Avana" })).toBeEnabled()
  })

  it("opens immediately after an intent-loaded trigger requests the module", () => {
    render(<SearchCommand initialOpen />)
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("lists the server index's markets when the header has no session", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            pools: [],
            assets: [],
            lendMarkets: [
              {
                marketId: "ethereum-gho",
                asset: { symbol: "GHO", name: "Gho Token" },
                utilization: 0.1,
                supplyApy: 0.03,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    )
    vi.stubGlobal("fetch", fetchMock)
    render(<SearchCommand initialOpen />)
    expect(await screen.findByText("Gho Token")).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith("/api/search-index", expect.anything())
  })

  it("searches every row, Solana Spokes included, and quotes a borrow rate as the Borrow rows do", async () => {
    const visual = { symbol: "USDC", shortLabel: "US", bgClass: "", textClass: "" }
    const asset = (spokeId: string, availableUsd: number) => ({
      id: `${spokeId}:usdc`,
      spokeId,
      symbol: "USDC",
      name: `USD Coin ${spokeId}`,
      subtitle: "",
      borrowApr: 5.31,
      riskPremiumAprPct: 0.53,
      totalBorrowedUsd: 1,
      utilization: 0.5,
      availableUsd,
      hasWalletBalance: false,
      visual,
      trendUp: true,
      category: "stable",
    })
    const lendMarkets = Array.from({ length: 16 }, (_, index) => ({
      marketId: `market-${index}`,
      asset: { symbol: `TK${index}`, name: `Token ${index}` },
      utilization: 0.1,
      supplyApy: 0.03,
    }))
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ pools: [], assets: [asset("uni-v2", 10), asset("raydium-clmm", 20)], lendMarkets }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    )
    vi.resetModules()
    const { SearchCommand: FreshSearchCommand } = await import("@/app/components/search-command")
    render(<FreshSearchCommand initialOpen />)
    expect(await screen.findByText("USD Coin uni-v2")).toBeInTheDocument()
    // A Solana Spoke's row is a Borrow → Borrowable row like any other (E1, 23 Dec: 5 of Sandbox's 17 GHO rows were hidden).
    expect(screen.getByText("USD Coin raydium-clmm")).toBeInTheDocument()
    // 5.31% APR is 5.45% APY, the premium's 0.53% APR its "+0.55%".
    expect(screen.getAllByText("5.45% APY")).toHaveLength(2)
    expect(screen.getAllByText("+0.55%")).toHaveLength(2)
    const { fireEvent } = await import("@testing-library/react")
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Token 15" } })
    // The 16th Earn market is searchable: no cap before the ranking.
    expect(await screen.findByText("Token 15")).toBeInTheDocument()
  })

  it("quotes a pool's Max LTV and its page's Available to borrow, and lists every match under its true count", async () => {
    const visual = { symbol: "GHO", shortLabel: "GH", bgClass: "", textClass: "" }
    const pool = (id: string, availableToBorrowUsd?: number) => ({
      id,
      name: "WETH / USDC",
      venue: "Uniswap v3",
      feeTier: "0.05%",
      tvlUsd: 1,
      spoke: "s",
      spokeLabel: "S",
      dexId: "u",
      dexLabel: "U",
      ltv: 80,
      dexes: [],
      borrowableTokens: [],
      aprMin: 1,
      aprMax: 1,
      availableUsd: 9_000_000,
      riskPremiumBps: 0,
      visuals: [visual, visual],
      constituents: [],
      collateralExampleUsd: 0,
      trendUp: true,
      ...(availableToBorrowUsd !== undefined ? { availableToBorrowUsd } : {}),
    })
    const assets = Array.from({ length: 17 }, (_, index) => ({
      id: `spoke-${index}:gho`,
      spokeId: `spoke-${index}`,
      symbol: "GHO",
      name: `GHO ${index}`,
      subtitle: "ethereum",
      borrowApr: 5,
      totalBorrowedUsd: 1,
      utilization: 0.5,
      availableUsd: 1000 + index,
      hasWalletBalance: false,
      visual,
      trendUp: true,
      category: "stable",
    }))
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ pools: [pool("p1", 1234), pool("p2")], assets, lendMarkets: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    )
    vi.resetModules()
    const { SearchCommand: FreshSearchCommand } = await import("@/app/components/search-command")
    render(<FreshSearchCommand initialOpen />)
    // The pool page's figure, and none where the bands could not say (never the Spoke's $9M cap).
    const subtitles = (await screen.findAllByText(/0\.05% pool fee/)).map((node) => node.textContent)
    expect(subtitles[0]).toMatch(/^\$1(,234|\.23K)\S* available \/ 0\.05% pool fee/)
    expect(subtitles[1]).toBe("0.05% pool fee / Uniswap v3")
    expect(screen.getAllByText("80% Max LTV")).toHaveLength(2)
    const { fireEvent } = await import("@testing-library/react")
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "gho" } })
    // All 17 under a badge of 17 (R4#9: 12 of 17), with no Hub id ("ethereum") in the line (R5#7).
    expect(await screen.findByText("GHO 16")).toBeInTheDocument()
    const section = screen.getByText("Assets to borrow").parentElement!
    expect(section.textContent).toContain("17")
    expect(screen.getAllByRole("option").filter((option) => option.textContent?.includes("GHO "))).toHaveLength(17)
    expect(screen.getByRole("listbox").textContent).not.toContain("ethereum")
  })

  it("quotes a Loop market at the leverage the Loop list shows, never the public cap (B4)", async () => {
    const token = (symbol: string) => ({ symbol, address: `0x${symbol}`, decimals: 6 })
    const loopMarket = (id: string, targetLeverage: number | undefined) => ({
      id,
      pairLabel: `USDC / USDT ${id}`,
      token0: token("USDC"),
      token1: token("USDT"),
      debt: { ...token("USDT"), reserveId: "1", borrowApy: 0.03 },
      maxLeverage: 10,
      netApyAtMax: 0.05,
      ...(targetLeverage != null ? { targetLeverage } : {}),
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ pools: [], assets: [], lendMarkets: [], loopMarkets: [loopMarket("a", 5.5), loopMarket("b", undefined)] }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    )
    vi.resetModules()
    const { SearchCommand: FreshSearchCommand } = await import("@/app/components/search-command")
    render(<FreshSearchCommand initialOpen />)
    expect(await screen.findByText("Debt USDT / Leverage 5.50×")).toBeInTheDocument()
    // Without a target the list falls back to the market's max, and so does search.
    expect(screen.getByText("Debt USDT / Leverage 10.00×")).toBeInTheDocument()
    expect(screen.getByRole("listbox").textContent).not.toContain("Max")
  })

  // R5#4: globals.css keeps the header live under the scrim of `[data-search-dialog]`; a search trigger is told from the
  // rest of the header by its wrapper. (jsdom does not run Radix's press-outside listener: checked in the browser.)
  it("marks its dialog and its trigger for the header's one-press rule", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })))
    const { container } = render(<SearchCommand initialOpen />)
    expect(screen.getByRole("dialog")).toHaveAttribute("data-search-dialog")
    expect(container.querySelector("[data-search-trigger] button")).not.toBeNull()
  })

  it("opens straight on its results, never on 'Loading results', once the page read the index while idle", async () => {
    vi.resetModules()
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            lendMarkets: [{ marketId: "ethereum-gho", asset: { symbol: "GHO", name: "Gho Token" }, utilization: 0.1, supplyApy: 0.03 }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { fetchSearchIndex, prefetchSearchIndex } = await import("@/app/lib/search/search-index-client")
    prefetchSearchIndex()
    await fetchSearchIndex()
    const { SearchCommand: FreshSearchCommand } = await import("@/app/components/search-command")
    render(<FreshSearchCommand initialOpen />)
    // On the first render: no wait, no loading panel.
    expect(screen.getByText("Gho Token")).toBeInTheDocument()
    expect(screen.queryByText("Loading results")).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  // Checklist 92 (Sepolia QA, 23 Dec 2026): "portfolio", "rewards" and "umbrella" found nothing.
  it("finds the app's pages by name, first, and opens them; an empty query keeps the markets' landing view", async () => {
    vi.resetModules()
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              lendMarkets: [
                { marketId: "ethereum-gho", asset: { symbol: "GHO", name: "Gho Token" }, utilization: 0.1, supplyApy: 0.03 },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    )
    const { fireEvent } = await import("@testing-library/react")
    const { SearchCommand: FreshSearchCommand } = await import("@/app/components/search-command")
    render(<FreshSearchCommand initialOpen />)
    expect(await screen.findByText("Gho Token")).toBeInTheDocument()
    expect(screen.queryByText("Pages")).toBeNull()

    const input = screen.getByRole("combobox")
    for (const [query, page] of [
      ["portfolio", "Portfolio"],
      ["rewards", "Rewards"],
      ["umbrella", "Umbrella"],
      ["support", "Support Center"],
      ["ask", "Ask AI"],
    ] as const) {
      fireEvent.change(input, { target: { value: query } })
      expect(screen.getByText("Pages")).toBeInTheDocument()
      expect(screen.getByRole("option", { name: new RegExp(page) })).toBeInTheDocument()
      expect(screen.queryByText("No results found")).toBeNull()
    }

    // The page is the first option, so Enter opens it.
    fireEvent.change(input, { target: { value: "portfolio" } })
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Portfolio")
    fireEvent.keyDown(input, { key: "Enter" })
    expect(push).toHaveBeenCalledWith("/portfolio")
  })

  // Enter on "umbrella" closed the palette and left the old page while the new one loaded (23 Dec): every page opens by
  // Enter and by a press, and the highlighted one is fetched ahead.
  it("opens every page by Enter and by a press, fetching the highlighted one ahead", async () => {
    const { fireEvent } = await import("@testing-library/react")
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ lendMarkets: [] }), { status: 200, headers: { "content-type": "application/json" } })),
    )
    const { SearchCommand: Fresh, SEARCH_PAGES } = await import("@/app/components/search-command")
    for (const page of SEARCH_PAGES) {
      for (const how of ["enter", "press"] as const) {
        push.mockReset()
        prefetch.mockReset()
        const view = render(<Fresh initialOpen />)
        const input = screen.getByRole("combobox")
        fireEvent.change(input, { target: { value: page.name.toLowerCase() } })
        const first = (await screen.findAllByRole("option"))[0]!
        expect(first).toHaveTextContent(page.name)
        expect(prefetch).toHaveBeenCalledWith(page.href, { kind: "full" })
        if (how === "enter") fireEvent.keyDown(input, { key: "Enter" })
        else fireEvent.click(first)
        expect(push).toHaveBeenCalledWith(page.href)
        expect(screen.queryByRole("dialog")).toBeNull()
        view.unmount()
      }
    }
  })

  it("rides the sheet on a phone keyboard that covers the page, only while typing", async () => {
    const { fireEvent } = await import("@testing-library/react")
    const { SearchCommand: Fresh, searchKeyboardInset } = await import("@/app/components/search-command")
    const viewport = Object.assign(new EventTarget(), { height: 852, offsetTop: 0 })
    vi.stubGlobal("visualViewport", viewport)
    vi.stubGlobal("innerHeight", 852)
    expect(searchKeyboardInset()).toBe("")
    render(<Fresh initialOpen />)
    const dialog = screen.getByRole("dialog")
    const input = screen.getByRole("combobox")
    fireEvent.focus(input)
    const { act } = await import("@testing-library/react")
    act(() => {
      viewport.height = 512
      viewport.dispatchEvent(new Event("resize"))
    })
    expect(searchKeyboardInset()).toBe("340:512")
    expect(dialog.style.getPropertyValue("--search-keyboard")).toBe("340px")
    expect(dialog.style.getPropertyValue("--search-visible-height")).toBe("512px")
    fireEvent.blur(input)
    expect(dialog.style.getPropertyValue("--search-keyboard")).toBe("")
  })

  it("lists no page for a market query, and none for one letter", async () => {
    const { matchSearchPages } = await import("@/app/components/search-command")
    const t = (key: string) => key
    expect(matchSearchPages("gho", t)).toEqual([])
    expect(matchSearchPages("e", t)).toEqual([])
    expect(matchSearchPages("earn", t).map((page) => page.href)).toEqual(["/earn"])
    expect(matchSearchPages("center", t).map((page) => page.href)).toEqual(["/support-center"])
    // The reader's language: a translated name is found too.
    const fr = (key: string) => (key === "Portfolio" ? "Portefeuille" : key)
    expect(matchSearchPages("portef", fr).map((page) => page.title)).toEqual(["Portefeuille"])
  })
})
