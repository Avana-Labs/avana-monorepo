import { act, cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

// The page's own "after the first frame" switch, set by hand here: false for a click's first frame and while the page
// is kept behind another, true otherwise.
const gate = vi.hoisted(() => ({ whole: true, listeners: new Set<() => void>() }))
vi.mock("@/app/lib/navigation/first-screen", async (original) => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => {
    gate.listeners.add(listener)
    return () => void gate.listeners.delete(listener)
  }
  return {
    ...(await original<typeof import("@/app/lib/navigation/first-screen")>()),
    useAfterFirstFrame: () => useSyncExternalStore(subscribe, () => gate.whole, () => true),
  }
})

import type { BorrowPoolRow, DexGroup } from "@/app/lib/borrow-market-rows"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { stubIdleMoments, unstubWindow } from "@/app/lib/ui/__tests__/window-width-test-utils"
import { CollateralPoolsTable } from "../collateral-pools-table"

const SPOKES = 6
const ROWS = 4

const pool = (spoke: number, row: number) =>
  ({
    id: `pool-${spoke}-${row}`,
    name: `TK${spoke}${row} / USDC`,
    venue: "Uniswap v3",
    feeTier: "0.30%",
    tvlUsd: 1_000_000 * (row + 1),
    spoke: `0x${String(spoke).padStart(40, "0")}`,
    spokeLabel: `Spoke ${spoke}`,
    dexId: "uniswap",
    dexLabel: "Uniswap",
    // Not in name order, so sorting by it moves the rows.
    ltv: [60, 80, 50, 70][row],
    dexes: [{ id: "uniswap", label: "Uniswap" }],
    borrowableTokens: [],
    aprMin: 3.9,
    aprMax: 3.9,
    availableUsd: 25_000_000,
    riskPremiumBps: 20,
    capacityFilledPct: 40,
    visuals: [
      { symbol: "WETH", shortLabel: "W", bgClass: "bg-indigo-100", textClass: "text-indigo-700" },
      { symbol: "USDC", shortLabel: "U", bgClass: "bg-sky-100", textClass: "text-sky-700" },
    ],
    constituents: [],
    collateralExampleUsd: 1000,
    trendUp: true,
  }) as unknown as BorrowPoolRow

const groups = [
  {
    dex: { id: "uniswap", label: "Uniswap" },
    spokes: Array.from({ length: SPOKES }, (_, spoke) => ({
      spoke: { id: `0x${String(spoke).padStart(40, "0")}`, label: `Spoke ${spoke}` },
      rows: Array.from({ length: ROWS }, (_, row) => pool(spoke, row)),
    })),
  },
] as unknown as DexGroup[]

function renderList() {
  return render(
    asViewer(
      <CollateralPoolsTable
        groups={groups}
        borrowAssetsBySpoke={{}}
        onViewMarket={vi.fn()}
        onUseAsCollateral={vi.fn()}
        onBorrowAsset={vi.fn()}
      />,
      false,
    ),
  )
}

let idle = stubIdleMoments()
/** The page draws what it left for its idle moments, to the end. */
const settle = async () => {
  while (idle.count()) await act(async () => void idle.next())
}
const setWhole = (whole: boolean) =>
  act(() => {
    gate.whole = whole
    for (const listener of gate.listeners) listener()
  })

const sections = (host: Element) => [...host.querySelectorAll("[data-testid=borrow-spoke-section]")]
const titles = (host: Element) =>
  sections(host).map((section) => section.querySelector("[data-testid=borrow-spoke-title] .break-words")?.textContent)
const rooms = (host: Element) => [...host.querySelectorAll<HTMLElement>("[data-testid=borrow-spokes-room]")]
const pairs = (section: Element) => [...section.querySelectorAll("tbody tr td:nth-child(2)")].map((cell) => cell.textContent)

beforeEach(() => {
  idle = stubIdleMoments()
  gate.whole = true
  vi.stubGlobal("innerHeight", 768)
  // The room for the Spokes not drawn starts below the window.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ top: 5_000 }) as DOMRect)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  unstubWindow()
})

describe("Borrow's Spokes on a page opened by a click", () => {
  it("draws the Spokes on the first screen over one empty box as tall as the rest, then every Spoke", async () => {
    gate.whole = false
    const { container } = renderList()
    // A 768px window: the first Spoke's rows end below its bottom, so the second starts off screen.
    expect(titles(container)).toEqual(["Spoke 0"])
    expect(container.querySelectorAll("tbody tr")).toHaveLength(ROWS)
    // Five Spokes of a 93px head and four 66px rows, and the four 40px gaps between them.
    expect(rooms(container).map((room) => room.style.height)).toEqual(["1945px"])
    expect(rooms(container)[0]).toHaveAttribute("aria-hidden", "true")
    expect(rooms(container)[0]?.textContent).toBe("")

    setWhole(true)
    await settle()
    expect(titles(container)).toHaveLength(SPOKES)
    expect(container.querySelectorAll("tbody tr")).toHaveLength(SPOKES * ROWS)
    expect(rooms(container)).toEqual([])
    // Each row still names its pair once, in the page's order.
    expect(sections(container).flatMap(pairs).filter((name) => name?.includes("TK52"))).toHaveLength(1)
  })

  it("draws every Spoke at once when the page is whole from its first render", () => {
    const { container } = renderList()
    expect(titles(container)).toHaveLength(SPOKES)
    expect(rooms(container)).toEqual([])
  })
})

describe("Borrow's Spokes while their page is kept behind another", () => {
  it("keeps a Spoke's sort for when it is drawn again", async () => {
    const { container } = renderList()
    const fourth = () => sections(container)[3]!
    const inNameOrder = pairs(fourth())
    fireEvent.click(within(fourth() as HTMLElement).getByRole("button", { name: /Max LTV/ }))
    const sorted = pairs(fourth())
    expect(sorted).not.toEqual(inNameOrder)

    setWhole(false)
    expect(titles(container)).toEqual(["Spoke 0"])
    setWhole(true)
    await settle()
    expect(titles(container)).toHaveLength(SPOKES)
    expect(pairs(fourth())).toEqual(sorted)
  })

  it("keeps a Spoke drawn while its own Borrowable tab is open", () => {
    const { container } = renderList()
    const third = sections(container)[2] as HTMLElement
    fireEvent.click(within(within(third).getByTestId("borrow-spoke-title").parentElement!).getByRole("button", { name: "Borrowable" }))
    setWhole(false)
    expect(titles(container)).toEqual(["Spoke 0", "Spoke 2"])
    // The Spoke between them and the three after the kept one hold their room.
    expect(rooms(container).map((room) => room.style.height)).toEqual(["357px", "1151px"])
  })
})
