import { act, cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), bfcacheId: undefined as string | undefined }))
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/earn",
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { LendAssetRow } from "@/app/lib/data/lend-rows"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { LendAssetSpokes } from "../lend-asset-spokes"

const row = (symbol: string, name: string, apyValue: number): LendAssetRow => ({
  symbol,
  name,
  apy: `${apyValue.toFixed(2)}%`,
  apyValue,
  unitPriceUsd: 1,
  totalDepositsPrimary: "1.00M",
  totalDepositsSecondary: "$1.0M",
  totalDepositsValue: 1_000_000,
  availableLiquidityPrimary: "0.50M",
  availableLiquiditySecondary: "$0.5M",
  availableLiquidityValue: 500_000,
  hub: "0x00000000000000000000000000000000000000e1",
  hubLabel: "Avana Ethereum Hub",
  market: symbol.toLowerCase(),
  chainId: 1,
})

/** Three stablecoins, then twelve ETH tokens: the second group runs past a 900px window. */
const groups = [
  { title: "Stablecoins", rows: [row("USDC", "USD Coin", 4.5), row("USDT", "Tether", 4.1), row("DAI", "Dai", 3.9)] },
  { title: "ETH", rows: Array.from({ length: 12 }, (_, index) => row(`WETH${index}`, `Wrapped Ether ${String(index).padStart(2, "0")}`, index)) },
]

let frames: (() => void)[] = []
const paint = () =>
  act(() => {
    for (const frame of frames.splice(0)) frame()
    vi.runOnlyPendingTimers()
  })
const renderList = () => render(asViewer(<LendAssetSpokes groups={groups} onDeposit={vi.fn()} />, false))
const bodyRows = (container: HTMLElement) => container.querySelectorAll("tbody tr").length
const reserved = (container: HTMLElement) => container.querySelector<HTMLElement>("#markets div[aria-hidden][style*=height]")

beforeEach(() => {
  frames = []
  vi.useFakeTimers()
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run))
  vi.stubGlobal("cancelAnimationFrame", () => undefined)
  vi.stubGlobal("innerHeight", 900)
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  )
  window.dispatchEvent(new Event("pointerdown"))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  router.bfcacheId = undefined
})

describe("Earn's list on a page opened by a click", () => {
  beforeEach(() => {
    router.bfcacheId = "_b_7_"
  })

  it("draws the rows on screen first and holds the room of the rest", () => {
    const { container } = renderList()
    // The first group whole, and the second down to the window's bottom.
    expect(bodyRows(container)).toBeLessThan(15)
    expect(container.querySelectorAll("h2")).toHaveLength(2)
    expect(container.textContent).toContain("USD Coin")
    const drawn = bodyRows(container)
    // The rows left out, less the gap the box itself adds.
    expect(reserved(container)?.style.height).toBe(`${(15 - drawn) * 66 - 56}px`)
  })

  it("draws every row, in the same order, once that frame is painted", () => {
    const { container } = renderList()
    paint()
    expect(bodyRows(container)).toBe(15)
    expect(reserved(container)).toBeNull()
    const names = [...container.querySelectorAll("tbody tr td:nth-child(2) a")].map((link) => link.textContent)
    expect(names.slice(0, 3)).toEqual(["Dai", "Tether", "USD Coin"])
    expect(names.slice(3)).toEqual(groups[1]!.rows.map((entry) => entry.name))
  })

  it("draws the first rows of a group's own order, not of its order by name", () => {
    const whole = renderList()
    paint()
    // Sorted by APY, highest first: the group's first row is then its last by name.
    const eth = whole.container.querySelectorAll("table")[1]!
    fireEvent.click(within(eth).getByRole("button", { name: /APY/ }))
    const first = () => eth.querySelector("tbody tr td:nth-child(2) a")?.textContent
    expect(first()).toBe("Wrapped Ether 11")
  })
})

describe("Earn's list on the server's page", () => {
  it("is every row at once, with no room held", () => {
    router.bfcacheId = "_b_0_"
    const { container } = renderList()
    expect(bodyRows(container)).toBe(15)
    expect(reserved(container)).toBeNull()
  })
})

describe("a group's sort order", () => {
  it("outlives the group's rows leaving the page and coming back", () => {
    const { container, getByPlaceholderText } = renderList()
    const eth = () => container.querySelectorAll("table")[1]!
    fireEvent.click(within(eth()).getByRole("button", { name: /APY/ }))
    expect(eth().querySelector("tbody tr td:nth-child(2) a")?.textContent).toBe("Wrapped Ether 11")
    const search = getByPlaceholderText("Search assets")
    fireEvent.change(search, { target: { value: "Tether" } })
    expect(container.querySelectorAll("table")).toHaveLength(1)
    fireEvent.change(search, { target: { value: "" } })
    expect(eth().querySelector("tbody tr td:nth-child(2) a")?.textContent).toBe("Wrapped Ether 11")
  })
})
