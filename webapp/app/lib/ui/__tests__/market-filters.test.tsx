import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useState, type ReactElement } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { LanguageCode } from "@/app/components/display-preferences"
import { TRANSLATIONS, translate } from "@/app/lib/i18n/translations"
import {
  ASSET_TABS,
  BORROW_MARKET_OPTIONS,
  CHAIN_OPTIONS,
  EMPTY_MARKET_FILTERS,
  LEND_MARKET_OPTIONS,
  buildAssetOptions,
  lendFilterItem,
  type MarketFilterState,
} from "@/app/lib/markets/filters"

const i18n = vi.hoisted(() => ({ language: "EN" as string }))
const popover = vi.hoisted(() => ({ wait: undefined as Promise<void> | undefined }))

vi.mock("@/app/lib/ui/market-filter-popover", async (importOriginal) => {
  await popover.wait
  return importOriginal()
})

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({
    language: i18n.language,
    t: (key: string) => (i18n.language === "EN" ? key : translate(i18n.language as LanguageCode, key)),
  }),
}))

import { MarketFiltersBar } from "@/app/lib/ui/market-filters"
import { RAIL_FADE_CLASS } from "@/app/lib/ui/use-rail-fade"

beforeAll(() => {
  // Radix positions the panel with ResizeObserver; jsdom has none.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.HTMLElement.prototype.scrollIntoView ??= () => {}
  window.HTMLElement.prototype.hasPointerCapture ??= () => false
  window.HTMLElement.prototype.releasePointerCapture ??= () => {}
})

afterEach(() => {
  cleanup()
  i18n.language = "EN"
})

const ETHEREUM_HUB = { hub: "0x00000000000000000000000000000000000000e1", hubLabel: "Avana Ethereum Hub" }
const BASE_HUB = { hub: "0x00000000000000000000000000000000000000b1", hubLabel: "Avana Base Hub" }

const ROWS = [
  { symbol: "USDC", name: "USD Coin", ...ETHEREUM_HUB },
  { symbol: "USDT", name: "Tether USD", ...ETHEREUM_HUB },
  { symbol: "WETH", name: "Wrapped Ether", ...BASE_HUB },
  { symbol: "WBTC", name: "Wrapped BTC", ...BASE_HUB },
  { symbol: "AAVE", name: "Aave Token", ...ETHEREUM_HUB },
]

function Harness({
  onChange,
  sheetFacets,
  trailing,
}: {
  onChange?: (next: MarketFilterState) => void
  sheetFacets?: "assets" | "all"
  trailing?: ReactElement
}) {
  const [value, setValue] = useState<MarketFilterState>(EMPTY_MARKET_FILTERS)
  const [search, setSearch] = useState("")
  return (
    <MarketFiltersBar
      items={ROWS.map((row) => lendFilterItem(row))}
      value={value}
      onChange={(update) => {
        setValue((current) => {
          const next = typeof update === "function" ? update(current) : update
          onChange?.(next)
          return next
        })
      }}
      marketOptions={LEND_MARKET_OPTIONS}
      assetOptions={buildAssetOptions(ROWS)}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder="Search assets"
      sheetFacets={sheetFacets}
      trailing={trailing}
    />
  )
}

/** Renders, then waits for the lazily loaded Radix popover to replace the static pills. */
async function renderBar(ui: ReactElement) {
  const result = render(ui)
  await waitFor(() => expect(result.container.querySelector("[data-pill=static]")).toBeNull())
  return result
}

function openFacet(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }))
  return screen.getByRole("dialog")
}

describe("MarketFiltersBar", () => {
  it("opens a pill clicked before the popover chunk loads", async () => {
    let resolve!: () => void
    popover.wait = new Promise<void>((ready) => { resolve = ready })
    try {
      render(<Harness />)
      const trigger = screen.getByRole("button", { name: /^Markets$/ })
      expect(trigger.closest("[data-pill=static]")).not.toBeNull()
      fireEvent.click(trigger)
      await act(async () => {
        resolve()
        await import("@/app/lib/ui/market-filter-popover")
      })
      const panel = await screen.findByRole("dialog", {}, { timeout: 5_000 })
      expect(within(panel).getByText("Markets", { selector: "span" })).toBeInTheDocument()
      expect(within(panel).getByRole("checkbox", { name: /Forex Based/ })).toBeInTheDocument()
    } finally {
      resolve()
      popover.wait = undefined
    }
  })

  // M2 (3 Dec 2026): on a phone the pills ran off the screen's edge ("Assets") as if cut.
  it("keeps the pills whole on one scrolling line below lg, fading only the edges with more pills", () => {
    render(<Harness />)
    const rail = screen.getByTestId("market-filters-rail")
    expect(rail).toHaveClass("overflow-x-auto", "[scrollbar-width:none]", "lg:flex-wrap", "lg:overflow-visible")
    // Edge to edge of a phone's screen, the first pill still in line with the content at rest.
    expect(rail).toHaveClass("max-md:-mx-3", "max-md:px-3")
    for (const name of RAIL_FADE_CLASS.lg.split(" ")) expect(rail).toHaveClass(name)
    // No fixed fade: the shared rail's one also faded the end of a row already scrolled to.
    expect(rail.className).not.toMatch(/max-md:\[mask-image/)
    // jsdom lays nothing out, so every pill fits and no edge fades.
    expect(rail).toHaveAttribute("data-fade", "none")
    for (const pill of rail.querySelectorAll("[data-facet]")) expect(pill).toHaveClass("shrink-0")
  })

  it("renders the three filter pills and the page search once", () => {
    render(<Harness />)
    for (const name of [/All Chains/, /^Markets$/, /^Assets$/]) {
      expect(screen.getAllByRole("button", { name })).toHaveLength(1)
    }
    // A chain has one Hub, so the chain filter covers Hubs: no Hubs pill.
    expect(screen.queryByRole("button", { name: /Hubs/ })).toBeNull()
    expect(screen.getAllByRole("textbox", { name: "Search assets" })).toHaveLength(1)
  })

  it("opens and closes a panel from its pill", async () => {
    await renderBar(<Harness />)
    const trigger = screen.getByRole("button", { name: /All Chains/ })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const panel = screen.getByRole("dialog")
    expect(within(panel).getByText("Filter by")).toBeInTheDocument()
    for (const chain of CHAIN_OPTIONS.filter((option) => option.id !== "solana")) {
      expect(within(panel).getByRole("checkbox", { name: new RegExp(chain.label) })).toBeInTheDocument()
    }
    // Solana is listed only in Sandbox.
    expect(within(panel).queryByRole("checkbox", { name: /Solana/ })).toBeNull()
    fireEvent.keyDown(panel, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("names the chain pill after the selection", async () => {
    const onChange = vi.fn()
    await renderBar(<Harness onChange={onChange} />)
    const panel = openFacet(/All Chains/)
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Ethereum/ }))
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_MARKET_FILTERS, chains: ["ethereum"] })
    expect(within(panel).getByRole("checkbox", { name: /Ethereum/ })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByRole("button", { name: /^Ethereum/ })).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Base/ }))
    expect(screen.getByRole("button", { name: /Chains \(2\)/ })).toBeInTheDocument()
  })

  it("shows the selection count on the pill and clears it from the × and from Clear", async () => {
    const onChange = vi.fn()
    await renderBar(<Harness onChange={onChange} />)
    const panel = openFacet(/^Markets$/)
    const clear = within(panel).getByRole("button", { name: "Clear" })
    expect(clear).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Clear Markets filter" })).toBeNull()
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Forex Based/ }))
    fireEvent.click(within(panel).getByRole("checkbox", { name: /ETH Based/ }))
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_MARKET_FILTERS, markets: ["forex", "eth"] })
    expect(screen.getByRole("button", { name: "Markets (2)" })).toBeInTheDocument()
    expect(clear).toBeEnabled()
    fireEvent.click(clear)
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_MARKET_FILTERS)

    fireEvent.click(within(panel).getByRole("checkbox", { name: /Forex Based/ }))
    fireEvent.click(screen.getByRole("button", { name: "Clear Markets filter" }))
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_MARKET_FILTERS)
    expect(screen.getByRole("button", { name: /^Markets$/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear Markets filter" })).toBeNull()
  })

  it("keeps every option when toggled in quick succession", async () => {
    await renderBar(<Harness />)
    const panel = openFacet(/^Markets$/)
    const [first, second] = within(panel).getAllByRole("checkbox")
    act(() => {
      first.click()
      second.click()
    })
    expect(screen.getByRole("button", { name: "Markets (2)" })).toBeInTheDocument()
  })

  it("shows per-option counts that follow the other active filters", async () => {
    await renderBar(<Harness />)
    // USDC and USDT are Forex, WETH is ETH, WBTC is BTC, AAVE is Utility.
    let markets = openFacet(/^Markets$/)
    const count = (name: RegExp) => within(markets).getByRole("checkbox", { name }).textContent?.match(/\d+$/)?.[0]
    expect(count(/Forex Based/)).toBe("2")
    expect(count(/ETH Based/)).toBe("1")
    expect(count(/BTC Based/)).toBe("1")
    expect(count(/Utility Based/)).toBe("1")
    // A facet's own selection does not narrow its own counts.
    fireEvent.click(within(markets).getByRole("checkbox", { name: /ETH Based/ }))
    expect(count(/Forex Based/)).toBe("2")
    fireEvent.click(within(markets).getByRole("checkbox", { name: /ETH Based/ }))
    fireEvent.keyDown(markets, { key: "Escape" })

    const assets = openFacet(/^Assets$/)
    fireEvent.click(within(assets).getByRole("checkbox", { name: /USD Coin/ }))
    fireEvent.keyDown(assets, { key: "Escape" })

    markets = openFacet(/^Markets$/)
    expect(count(/Forex Based/)).toBe("1")
    expect(count(/ETH Based/)).toBe("0")
    expect(count(/Utility Based/)).toBe("0")
  })

  it("narrows a panel's options with its search box", async () => {
    await renderBar(<Harness />)
    const panel = openFacet(/^Markets$/)
    fireEvent.change(within(panel).getByRole("textbox", { name: "Search markets" }), { target: { value: "eth" } })
    expect(within(panel).getAllByRole("checkbox")).toHaveLength(1)
    fireEvent.change(within(panel).getByRole("textbox", { name: "Search markets" }), { target: { value: "zzz" } })
    expect(within(panel).queryAllByRole("checkbox")).toHaveLength(0)
    expect(within(panel).getByText("No matches")).toBeInTheDocument()
  })

  it("groups assets under tabs and hides tabs with no assets", async () => {
    await renderBar(<Harness />)
    const panel = openFacet(/^Assets$/)
    const tabs = within(panel).getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["All", "Stablecoins", "ETH", "BTC", "Other"])
    expect(within(panel).getAllByRole("checkbox")).toHaveLength(5)
    fireEvent.click(within(panel).getByRole("tab", { name: "Stablecoins" }))
    expect(
      within(panel)
        .getAllByRole("checkbox")
        .map((row) => row.textContent),
    ).toEqual(["Tether USDUSDT", "USD CoinUSDC"])
    fireEvent.click(within(panel).getByRole("checkbox", { name: /USD Coin/ }))
    expect(screen.getByRole("button", { name: "Assets (1)" })).toBeInTheDocument()
  })

  it("offers a single Clear all once anything is filtered", async () => {
    const onChange = vi.fn()
    await renderBar(<Harness onChange={onChange} />)
    expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull()
    const panel = openFacet(/^Markets$/)
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Forex Based/ }))
    fireEvent.keyDown(panel, { key: "Escape" })
    const assets = openFacet(/^Assets$/)
    fireEvent.click(within(assets).getByRole("checkbox", { name: /USD Coin/ }))
    fireEvent.keyDown(assets, { key: "Escape" })
    expect(screen.getAllByRole("button", { name: "Clear all" })).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }))
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_MARKET_FILTERS)
  })

  it("lists the Borrow DEXes", async () => {
    await renderBar(
      <MarketFiltersBar
        items={[]}
        value={EMPTY_MARKET_FILTERS}
        onChange={() => {}}
        marketOptions={BORROW_MARKET_OPTIONS}
        assetOptions={[]}
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Filter markets"
      />,
    )
    const panel = openFacet(/^Markets$/)
    expect(within(panel).getByRole("checkbox", { name: /Uniswap V3/ })).toBeEnabled()
    expect(within(panel).getByRole("checkbox", { name: /Aerodrome Slipstream/ })).toBeEnabled()
  })

  it("renders translated labels", async () => {
    i18n.language = "DE"
    await renderBar(<Harness />)
    expect(screen.getByRole("button", { name: /Alle Chains/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Knotenpunkte/ })).toBeNull()
    const panel = openFacet(/^Märkte$/)
    expect(within(panel).getByText("Märkte", { selector: "span" })).toBeInTheDocument()
    expect(within(panel).getByRole("checkbox", { name: /Forex-basiert/ })).toBeInTheDocument()
    expect(within(panel).getByRole("button", { name: "Löschen" })).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Forex-basiert/ }))
    expect(screen.getByRole("button", { name: "Märkte (1)" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Märkte-Filter löschen" })).toBeInTheDocument()
    act(() => {
      fireEvent.keyDown(panel, { key: "Escape" })
    })
  })
})

// M13 (3 Dec 2026): at 390px the row still cut its third pill ("Asset…") at the screen's edge.
describe("MarketFiltersBar on phones", () => {
  it("puts phones on one row: the search and one icon toggle; the pill rail hides below sm", () => {
    render(<Harness />)
    expect(screen.getByTestId("market-filters-rail")).toHaveClass("max-sm:hidden")
    const toggle = screen.getByTestId("market-filters-toggle")
    expect(toggle).toHaveAccessibleName("Filters")
    expect(toggle).toHaveClass("sm:hidden", "shrink-0")
    expect(toggle).toHaveAttribute("aria-haspopup", "dialog")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
  })

  it("opens network, Markets and Assets in the Activity sheet, applies each choice, and marks the toggle", async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} sheetFacets="all" />)
    fireEvent.click(screen.getByTestId("market-filters-toggle"))
    const sheet = await screen.findByRole("dialog", { name: "Filters" })
    // No title row and no ×: the grabber and the backdrop close it.
    expect(within(sheet).queryByRole("button", { name: "Close" })).toBeNull()
    expect(within(sheet).getByText("Network", { selector: "span" })).toBeInTheDocument()
    expect(within(sheet).getByText("Markets", { selector: "span" })).toBeInTheDocument()
    expect(within(sheet).getByText("Assets", { selector: "span" })).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole("checkbox", { name: /Forex Based/ }))
    fireEvent.click(within(sheet).getByRole("checkbox", { name: /USD Coin/ }))
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_MARKET_FILTERS, markets: ["forex"], assets: ["USDC"] })
    expect(screen.getByTestId("market-filters-toggle")).toHaveAccessibleName("Filters (2)")

    // One action: a brand button (white text in both themes) whose label is a single word.
    const done = within(sheet).getByRole("button", { name: "Done" })
    expect(done).toHaveClass("bg-brand", "text-brand-foreground")
    fireEvent.click(done)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("clears the sheet's sections from their own headings, and keeps Clear all for wider rows", async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} sheetFacets="all" />)
    fireEvent.click(screen.getByTestId("market-filters-toggle"))
    const sheet = await screen.findByRole("dialog", { name: "Filters" })
    fireEvent.click(within(sheet).getByRole("checkbox", { name: /ETH Based/ }))
    expect(screen.getByRole("button", { name: "Clear all", hidden: true })).toHaveClass("max-sm:hidden")
    const clears = within(sheet).getAllByRole("button", { name: "Clear" })
    fireEvent.click(clears[clears.length > 1 ? clears.length - 2 : 0])
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_MARKET_FILTERS)
  })

  // F29 (Josue, 23 Dec): on Lend, Borrow and Loop the phone sheet is Assets alone, its search and tabs pinned.
  it("shows only Assets in the Lend, Borrow and Loop sheet, without Network or Markets", async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByTestId("market-filters-toggle"))
    const sheet = await screen.findByRole("dialog", { name: "Filters" })
    expect(sheet).toHaveAttribute("data-sheet-facets", "assets")
    expect(within(sheet).queryByText("Network", { selector: "span" })).toBeNull()
    expect(within(sheet).queryByText("Markets", { selector: "span" })).toBeNull()
    expect(sheet.querySelector("[data-filter-options=chains]")).toBeNull()
    expect(sheet.querySelector("[data-filter-options=markets]")).toBeNull()
    expect(within(sheet).getByText("Assets", { selector: "span" })).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole("checkbox", { name: /USD Coin/ }))
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_MARKET_FILTERS, assets: ["USDC"] })
    expect(within(sheet).getByRole("button", { name: "Done" })).toBeInTheDocument()
  })

  it("pins the sheet's asset search and tabs: only the list under them scrolls", async () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId("market-filters-toggle"))
    const sheet = await screen.findByRole("dialog", { name: "Filters" })
    const list = sheet.querySelector<HTMLElement>("[data-filter-options=assets]")!
    const search = within(sheet).getByRole("textbox", { name: "Search assets" })
    const tabs = within(sheet).getByRole("tablist", { name: "Asset type" })
    // The list is the one scroller, filling what the pinned rows leave.
    expect(list).toHaveClass("min-h-0", "flex-1", "overflow-y-auto")
    expect(sheet).toHaveClass("flex", "flex-col")
    // The search and the tabs sit outside every scrolling box, so they never scroll away.
    for (const pinned of [search, tabs]) {
      expect(list.contains(pinned)).toBe(false)
      let node: HTMLElement | null = pinned.parentElement
      while (node && node !== sheet) {
        expect(node.className).not.toMatch(/overflow-y-auto/)
        node = node.parentElement
      }
      expect(node).toBe(sheet)
    }
    expect(search.closest("label")).toHaveClass("shrink-0")
    expect(tabs).toHaveClass("shrink-0")
  })

  it("keeps How it works in the phone row, after the search and before Filters, and out of the sheet", async () => {
    render(<Harness trailing={<button type="button">How it works</button>} />)
    const row = screen.getByTestId("market-filters-search-row")
    const how = within(row).getByRole("button", { name: "How it works" })
    // Never hidden on phones; the search moves ahead of it there, and Filters comes last.
    expect(how.parentElement).not.toHaveClass("max-sm:hidden")
    expect(how.parentElement).toHaveClass("contents")
    const search = within(row).getByRole("textbox", { name: "Search assets" }).closest("label")!
    expect(search).toHaveClass("max-sm:order-first")
    const toggle = within(row).getByTestId("market-filters-toggle")
    expect(how.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Wider rows keep How it works just before the search (its DOM order).
    expect(how.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(toggle)
    const sheet = await screen.findByRole("dialog", { name: "Filters" })
    expect(within(sheet).queryByRole("button", { name: "How it works" })).toBeNull()
  })

  it("translates the toggle and the sheet", async () => {
    i18n.language = "DE"
    render(<Harness />)
    expect(screen.getByTestId("market-filters-toggle")).toHaveAccessibleName("Filter")
    fireEvent.click(screen.getByTestId("market-filters-toggle"))
    expect(await screen.findByRole("dialog", { name: "Filter" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Fertig" })).toBeInTheDocument()
  })
})

describe("filter labels are translated in every locale", () => {
  const LOCALES: LanguageCode[] = ["AR", "DE", "ES", "FR", "HI", "ID", "JA", "KO", "NL", "PT", "RU", "TR", "ZH"]
  // Option labels are translated at runtime (not as t("…") literals), so the source-key parity
  // gate can't see them; check them here. Acronym tabs (ETH, BTC) read the same everywhere.
  const RUNTIME_KEYS = [
    ...CHAIN_OPTIONS.filter((option) => !option.brand).map((option) => option.label),
    ...LEND_MARKET_OPTIONS.map((option) => option.label),
    ...ASSET_TABS.filter((tab) => tab.id !== "eth" && tab.id !== "btc").map((tab) => tab.label),
    "Chains",
    "Hubs",
    "Markets",
    "Assets",
  ]

  it.each(LOCALES)("%s", (language) => {
    // A key may legitimately read the same as English (German "Chains"), as long as the locale
    // declares it; a key the locale never declares is an untranslated fallback.
    const dict = TRANSLATIONS[language] ?? {}
    const missing = RUNTIME_KEYS.filter((key) => !(key in dict) && translate(language, key) === key)
    expect(missing).toEqual([])
  })
})
