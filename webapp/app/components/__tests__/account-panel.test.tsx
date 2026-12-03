import type { AnchorHTMLAttributes } from "react"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ pathname: "/" }))

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next/link", () => ({
  default: ({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => (
    <a {...props} />
  ),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import {
  ACCOUNT_ACTIVITY_HREF,
  AccountPanelMenu,
  QUICK_ACTION_CARD_CLASS,
} from "@/app/components/site-chrome/account-panel"
import { useAccountPanelSlots } from "@/app/components/site-chrome/account-panel-slots"
import { HEADER_PANEL_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { QUICK_ACTIONS } from "@/app/components/site-chrome/header-actions"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { WALLET_TRIGGER_WIDTH } from "@/app/components/wallet-control-shared"

/** A made-up wallet: these tests never touch a real one. */
const ADDRESS = "0x1111222233334444555566667777888899990000"
const SHORT = "0x1111…0000"

let shownSlots: ReturnType<typeof useAccountPanelSlots> = []
function SlotProbe() {
  shownSlots = useAccountPanelSlots()
  return null
}

function open(props: Partial<Parameters<typeof AccountPanelMenu>[0]> = {}) {
  const onDisconnect = vi.fn()
  const view = render(
    <>
      <SlotProbe />
      <AccountPanelMenu size="desktop" address={ADDRESS} initialOpen onDisconnect={onDisconnect} {...props} />
    </>,
  )
  return { onDisconnect, view, panel: () => screen.getByTestId("account-panel") }
}

const classes = (element: Element) => (element.getAttribute("class") ?? "").split(" ")

beforeEach(() => {
  nav.pathname = "/"
  // A test network build: Ethereum Sepolia.
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("account trigger", () => {
  it("is the avatar, the short address and a chevron with no box, at the Connect button's width", () => {
    render(<AccountPanelMenu size="desktop" address={ADDRESS} />)
    const trigger = screen.getByRole("button", { name: `Account: ${SHORT}` })
    expect(trigger).toHaveTextContent(SHORT)
    expect(trigger).toHaveAttribute("title", ADDRESS)
    expect(classes(trigger).filter((name) => /^(border|bg-)/.test(name))).toEqual([])
    expect(classes(trigger)).toEqual(expect.arrayContaining(WALLET_TRIGGER_WIDTH.desktop.split(" ")))
    const parts = [...trigger.children]
    expect(parts).toHaveLength(3)
    expect(parts[1]).toHaveTextContent(SHORT)
    expect(parts[2]).toHaveAttribute("data-account-chevron")
    expect(classes(parts[2]!)).toEqual(expect.arrayContaining(["size-3", "group-data-[state=open]/account:rotate-180"]))
  })

  // H17: the Sandbox's control has no frame or fill either, only a light gray surface hover (never cyan).
  it.each(["desktop", "mobile"] as const)(
    "draws the Sandbox's control frameless at the same width on %s, with a gray hover",
    (size) => {
      render(<AccountPanelMenu size={size} address={ADDRESS} label="Sandbox" chip sandbox />)
      const chip = screen.getByRole("button", { name: "Account: Sandbox" })
      expect(classes(chip).filter((name) => /^(border|bg-)/.test(name))).toEqual([])
      expect(classes(chip)).toEqual(
        expect.arrayContaining([
          ...WALLET_TRIGGER_WIDTH[size].split(" "),
          "hover:bg-surface-hover",
          "data-[state=open]:bg-surface-hover",
          "text-foreground",
        ]),
      )
      expect(classes(chip).filter((name) => /brand/.test(name) && !name.startsWith("focus-visible:"))).toEqual([])
      expect(chip).toHaveTextContent("Sandbox")
      expect(chip.querySelector("[data-account-chevron]")).not.toBeNull()
    },
  )
})

describe("account panel", () => {
  it("opens in the header panels' frame: square top corners, Settings' width", () => {
    const { panel } = open()
    const frame = HEADER_PANEL_CLASS.split(" ").filter((name) => !/^p-\d/.test(name))
    expect(classes(panel())).toEqual(expect.arrayContaining([...frame, "w-[340px]"]))
  })

  it("shows the address with its network, Settings and Disconnect, then the value, Quick actions and Activity", () => {
    const { panel } = open()
    const content = panel()
    expect(content).toHaveAccessibleName(`Account: ${SHORT}`)
    expect(within(content).getByRole("heading", { level: 2 })).toHaveTextContent(SHORT)
    expect(within(content).getByTestId("account-network")).toHaveTextContent("Ethereum")
    expect(within(content).getByRole("button", { name: "Settings" })).toBeInTheDocument()
    expect(within(content).getByRole("button", { name: "Disconnect" })).toBeInTheDocument()
    // No close button on desktop: Escape or a click outside closes it, as Settings.
    expect(within(content).queryByRole("button", { name: "Close" })).toBeNull()
    const titles = within(content).getAllByRole("heading", { level: 3 })
    expect(titles.map((title) => title.textContent)).toEqual(["Quick actions", "Recent activity"])
    for (const title of titles) expect(classes(title)).toEqual(expect.arrayContaining(SECTION_TITLE_CLASS.split(" ")))
    expect(within(content).getByRole("link", { name: "View all" })).toHaveAttribute("href", ACCOUNT_ACTIVITY_HREF)
    expect(ACCOUNT_ACTIVITY_HREF.startsWith("/portfolio#")).toBe(true)
    expect(shownSlots.map((slot) => slot.kind).sort()).toEqual(["activity", "value"])
    for (const slot of shownSlots) expect(content.contains(slot.element)).toBe(true)
    // Top to bottom: the value's slot, Quick actions, then Activity's slot.
    const value = content.querySelector('[data-account-slot="value"]')!
    const grid = within(content).getByTestId("account-quick-actions")
    const activity = content.querySelector('[data-account-slot="activity"]')!
    expect(value.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(grid.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("lays Quick actions out as nine cards, three across, each a brand icon over its label", () => {
    const { panel } = open()
    const grid = within(panel()).getByTestId("account-quick-actions")
    expect(classes(grid)).toEqual(expect.arrayContaining(["grid", "grid-cols-3"]))
    const cards = within(grid).getAllByRole("link")
    expect(cards.map((card) => card.textContent)).toEqual(QUICK_ACTIONS.map((action) => action.label))
    expect(cards.map((card) => card.getAttribute("href"))).toEqual(QUICK_ACTIONS.map((action) => action.href))
    for (const card of cards) {
      expect(classes(card)).toEqual(expect.arrayContaining(QUICK_ACTION_CARD_CLASS.split(" ")))
      expect(classes(card)).toEqual(expect.arrayContaining(["border", "border-border", "[&_svg]:text-brand"]))
      expect(card.className).not.toMatch(/(^|\s)bg-brand/)
      expect(card.querySelector("svg")).not.toBeNull()
    }
  })

  it("closes on a Quick action", () => {
    const { panel } = open()
    fireEvent.click(within(panel()).getByRole("link", { name: "Swap" }))
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })

  it("disconnects and closes", () => {
    const { panel, onDisconnect } = open()
    fireEvent.click(within(panel()).getByRole("button", { name: "Disconnect" }))
    expect(onDisconnect).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("account-panel")).toBeNull()
    expect(shownSlots).toEqual([])
  })

  it("copies the full address", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    const { panel } = open()
    fireEvent.click(within(panel()).getByRole("button", { name: `Copy address ${ADDRESS}` }))
    await act(async () => {})
    expect(writeText).toHaveBeenCalledWith(ADDRESS)
    expect(within(panel()).getByRole("status")).toHaveTextContent("Copied")
  })

  it("opens the Sandbox's simulated wallet on the Sandbox network, with nothing to disconnect", () => {
    const { panel } = open({ label: "Sandbox", chip: true, sandbox: true, onDisconnect: undefined })
    expect(within(panel()).queryByRole("button", { name: "Disconnect" })).toBeNull()
    expect(within(panel()).getByTestId("account-network")).toHaveTextContent("Sandbox")
    expect(within(within(panel()).getByTestId("account-quick-actions")).getAllByRole("link")).toHaveLength(9)
  })

  it("closes on a page change", () => {
    const { view } = open()
    expect(screen.getByTestId("account-panel")).toBeInTheDocument()
    nav.pathname = "/portfolio"
    view.rerender(
      <>
        <SlotProbe />
        <AccountPanelMenu size="desktop" address={ADDRESS} initialOpen onDisconnect={vi.fn()} />
      </>,
    )
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })

  it("covers the whole screen on phones, with a plain 40px × and 40px icon buttons", () => {
    open({ size: "mobile" })
    const content = screen.getByTestId("account-panel")
    expect(content).toHaveAttribute("role", "dialog")
    expect(classes(content)).toEqual(expect.arrayContaining(["fixed", "inset-0"]))
    for (const name of ["Close", "Settings", "Disconnect"]) {
      const button = within(content).getByRole("button", { name })
      expect(classes(button)).toContain("size-10")
      expect(button.className).not.toMatch(/(^|\s)bg-brand/)
    }
    expect(within(within(content).getByTestId("account-quick-actions")).getAllByRole("link")).toHaveLength(9)
    fireEvent.click(within(content).getByRole("button", { name: "Close" }))
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })
})
