import type { AnchorHTMLAttributes } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/loop",
  useRouter: () => ({ push: router.push, replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    transitionTypes: _transitionTypes,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown; transitionTypes?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import { fireEvent, screen } from "@testing-library/react"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
import { TokenIcon } from "@/app/components/token-icon"
import type { LoopMarketRow } from "@/app/lib/loop-system/types"
import { ExploreLoopsMarketsTable, LOOP_COLUMN_CLASS, loopMarketIdOf } from "../explore-loops-markets-table"
import { TABLE_ACTION_BUTTON } from "@/app/lib/ui/table-row-hover"
import { ActionIcon } from "@/app/components/action-icon"
import { RAIL_FADE_CLASS } from "@/app/lib/ui/use-rail-fade"

const row = (overrides: Partial<LoopMarketRow> = {}): LoopMarketRow => ({
  href: "/loop/markets/usdc-usdt",
  category: "stable",
  swapFeeApr: "4.10%",
  protocol: "USDC / USDT",
  protocolIconSymbol: "USDC",
  token0Symbol: "USDC",
  token1Symbol: "USDT",
  fee: "StablePair",
  asset: "GHO",
  borrowApy: "5.00%",
  kind: "Loop",
  apy: "12.30%",
  apyLabel: "Net APY",
  partnerRewards: "10.0x",
  collateralFactor: 0.73,
  capacityFilledPct: 40,
  ...overrides,
})

const classesOf = (element: Element) => (element.getAttribute("class") ?? "").split(/\s+/)
/** A square box drawn around an icon: a ring, background or border on a wrapper that is not round. */
const squareBox = (element: Element) => {
  const names = classesOf(element)
  const decorated = names.some((name) => /^(ring-|bg-|border)/.test(name) && name !== "ring-0" && name !== "bg-transparent")
  return decorated && !names.includes("rounded-full")
}

afterEach(() => cleanup())

// Josue, 3 Dec 2026 (C10): the Loop table's second pair icon drew a thin vertical line over the first.
describe("overlapped pair icons", () => {
  it("draws the Loop table's second icon bare, with no ring, background or border", () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={[row()]} pageSize={12} />)
    const collateralIcons = [...container.querySelectorAll("tbody td:nth-child(2) img")].map((img) => img.parentElement!)
    expect(collateralIcons).toHaveLength(2)
    const second = collateralIcons[1]!
    expect(classesOf(second).filter((name) => /^(ring|bg-|border)/.test(name))).toEqual([])
    // DS1: the shared asset cell's pair (AssetPairIcons) overlaps the second icon by 8px.
    expect(second.closest('[class~="-ml-2"]')).not.toBeNull()
  })

  it("keeps any ring a caller adds round, on both shared token icons", () => {
    const { container } = render(
      <>
        <TokenIcon symbol="USDC" className="-ml-2 ring-2 ring-background" />
        <TokenBubble visual={{ symbol: "USDT", shortLabel: "US", bgClass: "", textClass: "", iconUrl: "/asset-icons/usdt.png" }} className="-ml-3" />
        <TokenIcon symbol="NOTATOKEN" ring />
      </>,
    )
    const wrappers = [...container.children]
    expect(wrappers).toHaveLength(3)
    for (const wrapper of wrappers) {
      expect(classesOf(wrapper)).toContain("rounded-full")
      expect(squareBox(wrapper)).toBe(false)
    }
  })
})

// Josue, 3 Dec 2026 (C11): CF leaves the table for the Collateral sub-line, which flips to the loop type on hover.
describe("Loop markets table without a CF column", () => {
  const renderTable = (rows: LoopMarketRow[]) =>
    render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)

  // Josue, 17 Dec: a row showing preview figures (M34) says so under each of them; a market on its own history does not.
  it("labels a preview row's Net APY and Fee APR with a small Preview label, and no other row", () => {
    const { container } = renderTable([
      row({ protocol: "AAA/BBB", href: "/loop/markets/a", apy: "30.00%", preview: true, previewFeeApr: true }),
      row({ protocol: "CCC/DDD", href: "/loop/markets/b", apy: "10.00%" }),
    ])
    const [first, second] = [...container.querySelectorAll("tbody tr")]
    const labels = [...first!.querySelectorAll("[data-preview-label]")]
    expect(labels.length).toBeGreaterThanOrEqual(2)
    for (const label of labels) expect(label.textContent).toBe("Preview")
    expect(second!.querySelector("[data-preview-label]")).toBeNull()
  })

  it("has no CF column, header or cell", () => {
    const { container } = renderTable([row()])
    // The sort arrow is left out: it marks Net APY, the default sort. The phones' figure menu (C42) is left out too.
    const headers = [...container.querySelectorAll("thead th")].map((th) => {
      const copy = th.cloneNode(true) as HTMLElement
      copy.querySelectorAll("[data-testid=phone-figure-menu]").forEach((menu) => menu.remove())
      return copy.textContent?.replace(/[\s↑↓]+/g, "")
    })
    expect(headers).toEqual([
      "#",
      "Collateral·CF",
      "Debt",
      "Leverage",
      "NetAPY",
      "BorrowAPY",
      "FeeAPR(24h)",
      "Utilization",
      "Quickactions",
    ])
    expect(container.querySelectorAll("colgroup col")).toHaveLength(9)
    expect(container.querySelectorAll("tbody tr:first-child td")).toHaveLength(9)
  })

  it("shows the CF under the pair, and the loop type on row hover with the Debt cell's flip", () => {
    const { container } = renderTable([row()])
    const cf = `${formatLtvPct(73)} CF`
    const subline = container.querySelector("[data-collateral-subline]")!
    const [touch, flip] = [...subline.children]
    // Touch screens keep the CF; on a hover screen the front face is the CF and the back face the loop type.
    expect(touch!.textContent).toBe(cf)
    const [front, back] = [...flip!.children]
    expect(front!.textContent).toBe(cf)
    expect(back!.textContent).toBe("Stable Loops")
    expect(front!.getAttribute("class")).toContain("group-hover:opacity-0")
    expect(back!.getAttribute("class")).toContain("group-hover:opacity-100")
    expect(container.querySelector("tbody tr")!.getAttribute("class")).toContain("group")
  })

  it("still sorts by CF, from the Collateral header", () => {
    const { container } = renderTable([
      row({ href: "/a", protocol: "A / A", collateralFactor: 0.73, apy: "12.00%" }),
      row({ href: "/b", protocol: "B / B", collateralFactor: 0.85, apy: "5.00%" }),
      row({ href: "/c", protocol: "C / C", collateralFactor: 0.5, apy: "20.00%" }),
    ])
    const order = () =>
      [...container.querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td:nth-child(2) a")!.getAttribute("href"))
    expect(order()).toEqual(["/c", "/a", "/b"])
    fireEvent.click(screen.getByRole("button", { name: /^CF/ }))
    expect(order()).toEqual(["/b", "/a", "/c"])
    fireEvent.click(screen.getByRole("button", { name: /^CF/ }))
    expect(order()).toEqual(["/c", "/a", "/b"])
  })
})

// C28 (3 Dec 2026): the columns were uneven, with an empty band after Utilization at the right edge. The figure
// columns now share the room evenly and each row ends on its Loop button, as Lend's Deposit and Borrow's Pledge do.
describe("Loop markets table columns and row action", () => {
  const renderTable = (rows: LoopMarketRow[]) => render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)
  /** A px width a column class sets from `lg` up (an `lg:w-[...]`), or 0 when the column shares the rest. */
  const lgWidth = (className: string) => Number(/\blg:w-\[(\d+)px\]/.exec(className)?.[1] ?? 0)

  it("lays the columns out in order, the figures sharing the room evenly and the action last", () => {
    const { container } = renderTable([row()])
    const cols = [...container.querySelectorAll("colgroup col")].map((col) => col.getAttribute("class") ?? "")
    expect(cols.slice(1)).toEqual([
      LOOP_COLUMN_CLASS.collateral,
      LOOP_COLUMN_CLASS.debt,
      LOOP_COLUMN_CLASS.leverage,
      LOOP_COLUMN_CLASS.netApy,
      LOOP_COLUMN_CLASS.borrowApy,
      LOOP_COLUMN_CLASS.feeApr,
      LOOP_COLUMN_CLASS.utilization,
      LOOP_COLUMN_CLASS.action,
    ])
    // Leverage, Net APY, Borrow APY and Utilization keep no width of their own from sm: they share the rest.
    for (const shared of [LOOP_COLUMN_CLASS.leverage, LOOP_COLUMN_CLASS.netApy, LOOP_COLUMN_CLASS.borrowApy, LOOP_COLUMN_CLASS.utilization]) {
      expect(shared).not.toMatch(/\b(sm|md|lg|xl):w-\[/)
    }
    // In the 1120px table (xl), the 48px index and the fixed columns leave about 112px for each shared column, as
    // wide as Fee APR's column within a few pixels: no figure column is much wider than the others.
    const fixed = 48 + [LOOP_COLUMN_CLASS.collateral, LOOP_COLUMN_CLASS.debt, LOOP_COLUMN_CLASS.feeApr, LOOP_COLUMN_CLASS.action]
      .map(lgWidth)
      .reduce((sum, width) => sum + width, 0)
    const shared = (1120 - fixed) / 4
    expect(shared).toBeGreaterThanOrEqual(104)
    expect(Math.abs(lgWidth(LOOP_COLUMN_CLASS.feeApr) - shared)).toBeLessThanOrEqual(16)
    // The action column, and its header, show from lg with the figure columns; the header row ends on it.
    expect(LOOP_COLUMN_CLASS.action).toMatch(/^hidden lg:table-column\b/)
    const lastHeader = container.querySelector("thead tr")!.lastElementChild!
    expect(lastHeader.getAttribute("class")).toContain("lg:table-cell")
    expect(lastHeader.getAttribute("class")).toContain("rounded-r-lg")
    expect(lastHeader.textContent).toBe("Quick actions")
  })

  it("ends each row on a Loop button styled as Lend's Deposit and Borrow's Pledge, opening that market's Loop", () => {
    router.push.mockClear()
    const { container } = renderTable([row({ href: "/loop/markets/usdc-usdt--gho" })])
    const cell = container.querySelector("tbody tr")!.lastElementChild!
    expect(cell.getAttribute("class")).toContain("lg:table-cell")
    const button = cell.querySelector("button")!
    expect(button.textContent).toBe("Loop")
    for (const name of TABLE_ACTION_BUTTON.split(" ")) expect(button.getAttribute("class")).toContain(name)
    // The list tables' split button: the label first (no leading icon), then a divider and the loop icon, both hidden
    // from assistive tech so the button is named "Loop".
    expect(screen.getByRole("button", { name: "Loop" })).toBe(button)
    const content = button.firstElementChild
    expect(content?.firstElementChild?.textContent).toBe("Loop")
    expect(content?.querySelector("[data-row-action-divider]")?.getAttribute("aria-hidden")).toBe("true")
    const icon = content?.lastElementChild
    expect(icon?.tagName.toLowerCase()).toBe("svg")
    expect(icon?.outerHTML).toBe(
      render(<ActionIcon label="loop" className="size-3.5 shrink-0" />).container.innerHTML,
    )
    fireEvent.click(button)
    expect(router.push).toHaveBeenCalledWith("/actions/loop/loop?market=usdc-usdt--gho")
  })

  it("reads the market's id from its page link", () => {
    expect(loopMarketIdOf("/loop/markets/eth-usdt--usdt")).toBe("eth-usdt--usdt")
    expect(loopMarketIdOf("/loop/markets/a%3Ab--c")).toBe("a:b--c")
  })
})

// M2 (3 Dec 2026): the category tabs ran off a phone's edge ("Smart Loop") as if cut.
describe("Loop category tabs on phones", () => {
  it("scroll on one line edge to edge, fading the edges with more tabs, and wrap from sm", () => {
    const { container } = render(
      <ExploreLoopsMarketsTable
        rows={[row(), row({ href: "/b", category: "blue-chip" }), row({ href: "/c", category: "smart" })]}
        pageSize={12}
      />,
    )
    const tabs = container.querySelector('[role="tablist"]')!
    expect(classesOf(tabs)).toEqual(
      expect.arrayContaining([
        "flex-nowrap",
        "overflow-x-auto",
        "[scrollbar-width:none]",
        "max-sm:-mx-3",
        "max-sm:px-3",
        "max-sm:w-[calc(100%+24px)]",
        "sm:flex-wrap",
        "sm:overflow-visible",
        ...RAIL_FADE_CLASS.sm.split(" "),
      ]),
    )
    // jsdom lays nothing out, so every tab fits and no edge fades.
    expect(tabs.getAttribute("data-fade")).toBe("none")
    const labels = [...tabs.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)
    expect(labels).toEqual(["All", "Stable Loops", "Blue-chip Loops", "Smart Loops"])
    for (const tab of tabs.querySelectorAll('[role="tab"]')) {
      expect(classesOf(tab)).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap"]))
    }
  })
})

// M1 (3 Dec 2026): phones keep one figure beside the asset, as the Lend and Borrow tables do: the Net APY, with the
// leverage as its sub-line, under a "Net APY · Leverage" header.
describe("Loop markets table on phones", () => {
  const renderTable = (rows: LoopMarketRow[]) => render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)

  // C42 (7 Dec 2026): a phone row is # · pair · one figure its header's menu picks, Net APY first.
  it("drops the Leverage column below sm and shows the one figure the header's menu picks", () => {
    const { container } = renderTable([row({ apy: "28.40%", partnerRewards: "5.00x" })])
    expect(LOOP_COLUMN_CLASS.leverage).toBe("hidden sm:table-column")
    const leverageHeader = container.querySelectorAll("thead th")[3]
    const leverageCell = container.querySelectorAll("tbody tr:first-child td")[3]
    expect(classesOf(leverageHeader!)).toEqual(expect.arrayContaining(["hidden", "sm:table-cell"]))
    expect(classesOf(leverageCell!)).toEqual(expect.arrayContaining(["hidden", "sm:table-cell"]))

    const netApy = container.querySelectorAll("tbody tr:first-child td")[4]!
    const phone = () => netApy.querySelector("[data-testid=phone-figure-value]")!
    expect(classesOf(phone())).toContain("sm:hidden")
    expect(phone().textContent).toBe("28.40%")
    const menu = container.querySelector("thead th:nth-child(5) [data-testid=phone-figure-menu]")!
    pickFromMenu(menu, "Leverage")
    expect(phone().textContent).toBe("5.00x")
  })

  it("offers Net APY, Leverage, Borrow APY, Fee APR (24h) and Utilization in the phone menu, # kept", () => {
    const { container } = renderTable([row({ capacityFilledPct: 40 })])
    const menu = container.querySelector("thead th:nth-child(5) [data-testid=phone-figure-menu]")!
    openPickerMenu(menu)
    expect(pickerMenuLabels()).toEqual([
      "Net APY",
      "Leverage",
      "Borrow APY",
      "Fee APR (24h)",
      "Utilization",
    ])
    pickFromMenu(menu, "Utilization")
    const ring = container.querySelector("tbody tr:first-child td:nth-child(5) [data-testid=phone-figure-value] [role=img]")
    expect(ring?.getAttribute("aria-label")).toMatch(/^Utilization /)
    expect(classesOf(container.querySelector("thead th")!).some((name) => name === "hidden")).toBe(false)
  })
})

// MB5 (4 Dec 2026): on a phone the tabs still read as cut at the right; the mask's fade alone was too faint.
describe("Loop category tabs' scroll cue", () => {
  const original = {
    scrollWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth"),
    clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
  }
  afterEach(() => {
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor)
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
    }
  })

  const renderTabs = () =>
    render(
      <ExploreLoopsMarketsTable
        rows={[row(), row({ href: "/b", category: "blue-chip" }), row({ href: "/c", category: "smart" })]}
        pageSize={12}
      />,
    )

  it("shows a chevron over the right edge while more tabs sit past it, on phones only", () => {
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: () => 420 })
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 351 })
    const { container } = renderTabs()
    expect(container.querySelector('[role="tablist"]')!.getAttribute("data-fade")).toBe("right")
    const cue = screen.getByTestId("loop-tabs-more")
    expect(cue).toHaveAttribute("aria-hidden", "true")
    expect(classesOf(cue)).toEqual(expect.arrayContaining(["pointer-events-none", "sm:hidden", "from-background"]))
    expect(cue.querySelector("svg")).not.toBeNull()
  })

  it("shows no cue when every tab fits", () => {
    renderTabs()
    expect(screen.queryByTestId("loop-tabs-more")).toBeNull()
  })
})
