import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const prefetch = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, prefetch }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "en" }) }))
vi.mock("@/app/lib/page-loading", () => ({ triggerPageLoading: vi.fn() }))

const RECENT_KEY = "avana.search.recent"
const NAMES = Array.from({ length: 7 }, (_, index) => `Token ${index}`)
const lendMarkets = NAMES.map((name, index) => ({
  marketId: `market-${index}`,
  asset: { symbol: `TK${index}`, name },
  utilization: 0.1,
  supplyApy: 0.03,
}))

let SearchCommand: typeof import("@/app/components/search-command").SearchCommand

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ pools: [], assets: [], lendMarkets }), { status: 200, headers: { "content-type": "application/json" } })),
  )
  vi.resetModules()
  ;({ SearchCommand } = await import("@/app/components/search-command"))
})

beforeEach(() => {
  window.localStorage.clear()
  push.mockReset()
})
afterEach(cleanup)

/** Opens search, finds `name` and opens it, as a press on its row. */
async function openFromSearch(name: string) {
  const view = render(<SearchCommand initialOpen />)
  fireEvent.change(screen.getByRole("combobox"), { target: { value: name } })
  const option = (await screen.findAllByRole("option")).find((node) => node.textContent?.includes(name))!
  fireEvent.click(option)
  view.unmount()
}

const stored = () => JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]") as string[]

/** The Recent chips over the landing list, left to right. */
async function recentChips() {
  render(<SearchCommand initialOpen />)
  await screen.findAllByRole("option")
  const header = screen.queryByText("Recent")
  if (!header) return []
  return within(header.closest("section")!)
    .getAllByRole("button")
    .filter((button) => button.textContent !== "Clear")
    // The chip's name, after its token icon (a letter fallback here).
    .map((button) => button.lastElementChild?.textContent)
}

// Uniswap's search: the last markets you opened, as chips over the list, most recent first, five at most.
describe("search's recent markets", () => {
  it("remembers an opened market under avana.search.recent and shows it as a chip next time", async () => {
    await openFromSearch("Token 2")
    expect(push).toHaveBeenCalledTimes(1)
    expect(stored()).toHaveLength(1)
    expect(await recentChips()).toEqual(["Token 2"])
  })

  it("keeps five, the most recent first, and moves a market opened again to the front without a copy", async () => {
    for (const name of NAMES.slice(0, 6)) await openFromSearch(name)
    expect(stored()).toHaveLength(5)
    expect(await recentChips()).toEqual(["Token 5", "Token 4", "Token 3", "Token 2", "Token 1"])
    cleanup()

    await openFromSearch("Token 3")
    expect(stored()).toHaveLength(5)
    expect(new Set(stored()).size).toBe(5)
    expect(await recentChips()).toEqual(["Token 3", "Token 5", "Token 4", "Token 2", "Token 1"])
  })

  it("opens a market from its chip and keeps it first", async () => {
    await openFromSearch("Token 1")
    await openFromSearch("Token 4")
    render(<SearchCommand initialOpen />)
    await screen.findAllByRole("option")
    push.mockReset()
    fireEvent.click(within(screen.getByText("Recent").closest("section")!).getByRole("button", { name: /Token 1/ }))
    expect(push).toHaveBeenCalledTimes(1)
    cleanup()
    expect(await recentChips()).toEqual(["Token 1", "Token 4"])
  })

  it("leaves the chips as they were when a page is opened from search: they are markets", async () => {
    await openFromSearch("Token 0")
    await openFromSearch("Portfolio")
    expect(push).toHaveBeenLastCalledWith("/portfolio")
    expect(stored()).toHaveLength(1)
    expect(await recentChips()).toEqual(["Token 0"])
  })

  it("clears them with Clear", async () => {
    await openFromSearch("Token 0")
    render(<SearchCommand initialOpen />)
    await screen.findAllByRole("option")
    fireEvent.click(screen.getByRole("button", { name: "Clear" }))
    expect(window.localStorage.getItem(RECENT_KEY)).toBeNull()
    expect(screen.queryByText("Recent")).toBeNull()
  })

  it("shows no chips over a search, only on the landing view", async () => {
    await openFromSearch("Token 0")
    render(<SearchCommand initialOpen />)
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Token" } })
    await screen.findAllByRole("option")
    expect(screen.queryByText("Recent")).toBeNull()
  })
})
