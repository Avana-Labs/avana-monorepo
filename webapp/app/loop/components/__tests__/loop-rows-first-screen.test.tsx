import type { AnchorHTMLAttributes } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/loop",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    transitionTypes: _transitionTypes,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown; transitionTypes?: unknown }) => <a {...props} />,
}))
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

import type { LoopMarketRow } from "@/app/lib/loop-system/types"
import { stubIdleMoments, unstubWindow } from "@/app/lib/ui/__tests__/window-width-test-utils"
import { ExploreLoopsMarketsTable } from "../explore-loops-markets-table"

const ROWS = 20

const rows: LoopMarketRow[] = Array.from({ length: ROWS }, (_, index) => ({
  href: `/loop/markets/pair-${index}`,
  category: "stable",
  swapFeeApr: "4.10%",
  protocol: `TK${String(index).padStart(2, "0")} / USDT`,
  protocolIconSymbol: "USDC",
  token0Symbol: "USDC",
  token1Symbol: "USDT",
  fee: "StablePair",
  asset: "GHO",
  borrowApy: "5.00%",
  kind: "Loop",
  // Not in the list's order, so sorting by it moves the rows.
  apy: `${((index * 7) % ROWS) + 1}.00%`,
  apyLabel: "Net APY",
  partnerRewards: "10.0x",
  collateralFactor: 0.73,
  capacityFilledPct: 40,
}))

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

const drawnRows = (host: Element) => [...host.querySelectorAll("tbody tr:not([data-testid=loop-rows-room])")]
const rooms = (host: Element) => [...host.querySelectorAll<HTMLElement>("[data-testid=loop-rows-room]")]
const pairs = (host: Element) => drawnRows(host).map((row) => row.querySelector("td:nth-child(2) a")?.getAttribute("href"))

beforeEach(() => {
  idle = stubIdleMoments()
  gate.whole = true
  vi.stubGlobal("innerHeight", 768)
  // The room for the rows not drawn starts below the window.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ top: 5_000 }) as DOMRect)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  unstubWindow()
})

describe("Loop's rows on a page opened by a click", () => {
  it("draws the rows on the first screen over one empty row as tall as the rest, then every row", async () => {
    gate.whole = false
    const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={120} />)
    // A 768px window whose rows start 622px down shows three, the third cut by its edge.
    expect(drawnRows(container)).toHaveLength(3)
    // Seventeen rows of 66px.
    expect(rooms(container).map((room) => room.style.height)).toEqual(["1122px"])
    expect(rooms(container)[0]).toHaveAttribute("aria-hidden", "true")
    expect(rooms(container)[0]?.textContent).toBe("")

    setWhole(true)
    await settle()
    expect(rooms(container)).toEqual([])
    // Every market is there, each linked once, in the order a page drawn whole lists them.
    const staged = pairs(container)
    cleanup()
    gate.whole = true
    expect(staged).toEqual(pairs(render(<ExploreLoopsMarketsTable rows={rows} pageSize={120} />).container))
    expect([...staged].sort()).toEqual(rows.map((row) => row.href).sort())
  })

  it("draws every row at once when the page is whole from its first render", () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={120} />)
    expect(drawnRows(container)).toHaveLength(ROWS)
    expect(rooms(container)).toEqual([])
  })

  it("keeps the picked sort while its page is kept behind another, and draws the rows again in that order", async () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={120} />)
    const before = pairs(container)
    fireEvent.click(screen.getByRole("button", { name: /Leverage/ }))
    fireEvent.click(screen.getByRole("button", { name: /Collateral/ }))
    const sorted = pairs(container)
    expect(sorted).not.toEqual(before)

    setWhole(false)
    expect(pairs(container)).toEqual(sorted.slice(0, 3))
    setWhole(true)
    await settle()
    expect(pairs(container)).toEqual(sorted)
  })
})
