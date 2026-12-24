import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "en" }) }))
vi.mock("@/app/lib/page-loading", () => ({ triggerPageLoading: vi.fn() }))

import { LazySearchCommand } from "@/app/components/lazy-search-command"
import { SearchCommand } from "@/app/components/search-command"
import { HEADER_ICON_BUTTON_CLASS } from "@/app/components/site-chrome/chrome-styles"

const EMPTY_INDEX = { pools: [], assets: [], lendMarkets: [], loopMarkets: [] }

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(EMPTY_INDEX), { status: 200, headers: { "content-type": "application/json" } })),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState({}, "", "/")
})

const field = () => screen.getByRole("button", { name: "Search" })
const icon = () => screen.getByRole("button", { name: "Explore Avana" })

describe("desktop header search field", () => {
  it("shows the field from 1440px and the icon below it", () => {
    render(<SearchCommand tone="header" />)
    expect(field().className.split(" ")).toEqual(expect.arrayContaining(["hidden", "min-[1440px]:inline-flex"]))
    expect(icon().className.split(" ")).toEqual(
      expect.arrayContaining([...HEADER_ICON_BUTTON_CLASS.split(" ").filter((name) => name !== "inline-flex"), "min-[1440px]:hidden"]),
    )
    expect(field().className.split(" ")).not.toContain("min-[1440px]:hidden")
    // A muted field with a Ctrl K hint (⌘K on a Mac), never the brand colour.
    expect(field().className).toMatch(/\bbg-input\b/)
    expect(field().className).toMatch(/\bborder-border\b/)
    expect(field().className).toMatch(/focus-visible:ring-2/)
    expect(field().className).not.toMatch(/bg-brand/)
    expect(field()).toHaveTextContent("SearchCtrl K")
    expect(field()).toHaveAttribute("aria-keyshortcuts", "/ Control+K Meta+K")
  })

  it("opens the same palette from the field and from the icon", async () => {
    render(<SearchCommand tone="header" />)
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.click(field())
    expect(await screen.findByRole("dialog", { name: "Explore Avana" })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.click(icon())
    expect(await screen.findByRole("dialog", { name: "Explore Avana" })).toBeInTheDocument()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
  })

  it("keeps the icon in its open state (cyan) while the palette is open", async () => {
    const { container } = render(<SearchCommand tone="header" />)
    const iconButton = container.querySelector("[data-search-icon]")!
    expect(iconButton).toHaveAttribute("data-state", "closed")
    expect(iconButton.className).toContain("data-[state=open]:text-brand")
    fireEvent.click(iconButton)
    await screen.findByRole("dialog", { name: "Explore Avana" })
    expect(iconButton).toHaveAttribute("data-state", "open")
    expect(iconButton).toHaveAttribute("aria-expanded", "true")
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" })
    expect(iconButton).toHaveAttribute("data-state", "closed")
  })

  it("loads and opens the palette from the field before its code is loaded", async () => {
    render(<LazySearchCommand tone="header" />)
    fireEvent.click(field())
    expect(await screen.findByRole("dialog", { name: "Explore Avana" })).toBeInTheDocument()
  })

  // Josue, 23 Dec: search opens on its results, never on "Loading results".
  it("reads the search index once the page is idle", async () => {
    vi.stubGlobal("requestIdleCallback", (run: () => void) => (run(), 1))
    vi.stubGlobal("cancelIdleCallback", () => undefined)
    vi.resetModules()
    const { LazySearchCommand: FreshSearch } = await import("@/app/components/lazy-search-command")
    render(<FreshSearch tone="header" />)
    await act(async () => undefined)
    expect(fetch).toHaveBeenCalledTimes(1)
    fireEvent.pointerEnter(field())
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["/", { key: "/" }],
    ["Ctrl+K", { key: "k", ctrlKey: true }],
    ["Cmd+K", { key: "k", metaKey: true }],
  ])("opens one palette on %s", async (_name, keys) => {
    render(<LazySearchCommand tone="header" />)
    await act(async () => {
      fireEvent.keyDown(document.body, keys)
    })
    expect(await screen.findByRole("dialog", { name: "Explore Avana" })).toBeInTheDocument()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
  })

  it("leaves Ctrl/Cmd+K and / to the Ask AI page, where they start a new chat and focus its box", () => {
    window.history.replaceState({}, "", "/ask")
    render(<SearchCommand tone="header" />)
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true })
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.keyDown(document.body, { key: "/" })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("ignores / typed in a field", () => {
    render(
      <>
        <input aria-label="Amount" />
        <SearchCommand tone="header" />
      </>,
    )
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Amount" }), { key: "/" })
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
