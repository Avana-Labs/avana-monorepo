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
const network = vi.hoisted(() => ({ select: vi.fn(), requestConnect: vi.fn() }))
vi.mock("@/app/lib/network-mode/use-network-menu", () => ({
  useNetworkMenu: () => ({ options: [], current: "sandbox", switching: false, select: network.select }),
}))
vi.mock("@/app/lib/network-mode/try-testnet", () => ({ requestConnectAfterSwitch: network.requestConnect }))

import {
  ACCOUNT_ACTIVITY_HREF,
  AccountPanelMenu,
  QUICK_ACTION_ACCENT_TILE_CLASS,
  QUICK_ACTION_TILE_CLASS,
} from "@/app/components/site-chrome/account-panel"
import { useAccountPanelSlots } from "@/app/components/site-chrome/account-panel-slots"
import { HEADER_PANEL_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { QUICK_ACTIONS } from "@/app/components/site-chrome/header-actions"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { PANEL_END_LINK_CLASS } from "@/app/components/card-surface-tokens"
import { WALLET_TRIGGER_WIDTH } from "@/app/components/wallet-control-shared"

/** A made-up wallet: these tests never touch a real one. */
const ADDRESS = "0x1111222233334444555566667777888899990000"
const SHORT = "0x1111…0000"
const TRIGGER_SHORT = "0x11…000"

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
  network.select.mockClear()
  network.requestConnect.mockClear()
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
    expect(trigger).toHaveTextContent(TRIGGER_SHORT)
    expect(trigger).toHaveAttribute("title", ADDRESS)
    expect(classes(trigger).filter((name) => /^(border|bg-)/.test(name))).toEqual([])
    expect(classes(trigger)).toEqual(expect.arrayContaining(WALLET_TRIGGER_WIDTH.desktop.split(" ")))
    const parts = [...trigger.children]
    expect(parts).toHaveLength(3)
    expect(parts[0]).toHaveAttribute("data-testid", "wallet-avatar")
    expect(parts[1]).toHaveTextContent(TRIGGER_SHORT)
    expect(parts[2]).toHaveAttribute("data-account-chevron")
    expect(classes(parts[2]!)).toEqual(expect.arrayContaining(["size-3", "group-data-[state=open]/account:rotate-180"]))
  })

  // H17: the Sandbox's control has no frame or fill either, only a light gray surface hover (never cyan).
  it.each(["desktop"] as const)(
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

// Header B (Josue, 23 Dec): on a phone the Sandbox's control is its avatar alone in the round frame, named for readers.
it("draws the Sandbox's control on mobile as the avatar in a round frame", () => {
  render(<AccountPanelMenu size="mobile" address={ADDRESS} label="Sandbox" chip sandbox />)
  const chip = screen.getByRole("button", { name: "Account: Sandbox" })
  expect(classes(chip)).toEqual(expect.arrayContaining(["size-9", "rounded-full", "border", "border-border"]))
  expect(chip.querySelector("[data-testid='wallet-avatar']")).not.toBeNull()
  expect(chip.querySelector("[data-account-chevron]")).toBeNull()
  expect(chip).not.toHaveTextContent("Sandbox")
})

describe("account panel", () => {
  it("opens in the header panels' frame, Settings' width, scrolling inside its max height", () => {
    const { panel } = open()
    const frame = HEADER_PANEL_CLASS.split(" ").filter((name) => !/^p-\d/.test(name))
    expect(classes(panel())).toEqual(expect.arrayContaining([...frame, "w-[340px]", "overflow-y-auto"]))
  })

  // H18: the mode banner, the avatar, address and Log out; the value; nine soft tiles; Activity, then View activity.
  it("shows the testnet banner, the address with copy and Log out, then the value, tiles, Activity and View activity", () => {
    const { panel } = open()
    const content = panel()
    expect(content).toHaveAccessibleName(`Account: ${SHORT}`)
    expect(within(content).getByTestId("account-mode-banner")).toHaveTextContent("You're on testnet")
    // The address short and small (Josue, 5 Dec): its first and last four characters at 13px, copied whole.
    const heading = within(content).getByRole("heading", { level: 2 })
    expect(heading).toHaveTextContent(/^0x11…0000$/)
    expect(heading).toHaveAttribute("title", ADDRESS)
    expect(classes(heading)).toContain("text-[13px]")
    expect(within(content).getByRole("button", { name: `Copy address ${ADDRESS}` })).toBeInTheDocument()
    expect(within(content).getByRole("button", { name: "Log out" })).toHaveAttribute("title", "Log out")
    // No settings gear (Settings stays in the header), no close button on desktop, no Quick actions label.
    expect(within(content).queryByRole("button", { name: "Settings" })).toBeNull()
    expect(within(content).queryByRole("button", { name: "Close" })).toBeNull()
    expect(within(content).queryByText("Quick actions")).toBeNull()
    const titles = within(content).getAllByRole("heading", { level: 3 })
    expect(titles.map((title) => title.textContent)).toEqual(["Recent activity"])
    expect(classes(titles[0]!)).toEqual(expect.arrayContaining(SECTION_TITLE_CLASS.split(" ")))
    // One button opens the Activity page (Josue, 22 Dec 2026): View activity, with no View all activity under the rows.
    const portfolio = within(content).getByRole("link", { name: "View activity" })
    expect(portfolio).toHaveAttribute("href", ACCOUNT_ACTIVITY_HREF)
    expect(ACCOUNT_ACTIVITY_HREF).toBe("/activity")
    expect(within(content).queryByRole("link", { name: "View all activity" })).toBeNull()
    // The big round link that ends the panel, the same classes as the "⋯" sheet's View portfolio (Josue, 23 Dec).
    expect(classes(portfolio)).toEqual(PANEL_END_LINK_CLASS.split(" "))
    expect(shownSlots.map((slot) => slot.kind).sort()).toEqual(["activity", "value"])
    for (const slot of shownSlots) expect(content.contains(slot.element)).toBe(true)
    const value = content.querySelector('[data-account-slot="value"]')!
    // No card behind the net value: it sits on the panel, in line with the tiles.
    expect(classes(value).filter((name) => name.startsWith("bg-") || name.startsWith("rounded"))).toEqual([])
    const grid = within(content).getByTestId("account-quick-actions")
    const activity = content.querySelector('[data-account-slot="activity"]')!
    expect(value.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(grid.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(activity.compareDocumentPosition(portfolio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("lays all nine Quick actions out as gray tiles with cyan icons, the first one the solid cyan accent tile", () => {
    const { panel } = open()
    const grid = within(panel()).getByTestId("account-quick-actions")
    expect(classes(grid)).toEqual(expect.arrayContaining(["grid", "grid-cols-3"]))
    const tiles = within(grid).getAllByRole("link")
    expect(tiles.map((tile) => tile.textContent)).toEqual(QUICK_ACTIONS.map((action) => action.label))
    expect(tiles.map((tile) => tile.getAttribute("href"))).toEqual(QUICK_ACTIONS.map((action) => action.href))
    const [accent, ...rest] = tiles
    expect(classes(accent)).toEqual(QUICK_ACTION_ACCENT_TILE_CLASS.split(" "))
    expect(classes(accent)).toEqual(expect.arrayContaining(["bg-brand", "text-white", "[&_svg]:text-white"]))
    for (const tile of rest) {
      expect(classes(tile)).toEqual(QUICK_ACTION_TILE_CLASS.split(" "))
      expect(classes(tile)).toEqual(expect.arrayContaining(["bg-[hsl(var(--tile))]", "[&_svg]:text-brand"]))
    }
    for (const tile of tiles) {
      expect(classes(tile)).toEqual(
        expect.arrayContaining(["rounded-radius-control", "flex-col", "items-start", "justify-between", "text-left"]),
      )
      expect(classes(tile).filter((name) => /^border/.test(name))).toEqual([])
      expect(tile.querySelector("svg")).not.toBeNull()
    }
  })

  it("closes on a Quick action", () => {
    const { panel } = open()
    fireEvent.click(within(panel()).getByRole("link", { name: "Swap" }))
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })

  it("logs a chain wallet out by disconnecting it, and closes", () => {
    const { panel, onDisconnect } = open()
    fireEvent.click(within(panel()).getByRole("button", { name: "Log out" }))
    expect(onDisconnect).toHaveBeenCalledTimes(1)
    expect(network.select).not.toHaveBeenCalled()
    expect(screen.queryByTestId("account-panel")).toBeNull()
    expect(shownSlots).toEqual([])
  })

  it("logs the Sandbox out through the header switch's chain tab, then asks for Connect", () => {
    const { panel } = open({ label: "Sandbox", chip: true, sandbox: true, onDisconnect: undefined })
    // No Sandbox banner: the SANDBOX chip beside the address says it (Josue 7 Dec 2026).
    expect(within(panel()).queryByTestId("account-mode-banner")).toBeNull()
    expect(within(within(panel()).getByTestId("account-quick-actions")).getAllByRole("link")).toHaveLength(9)
    fireEvent.click(within(panel()).getByRole("button", { name: "Log out" }))
    expect(network.select).toHaveBeenCalledTimes(1)
    const target = network.select.mock.calls[0]?.[0]
    expect(target).toBeTruthy()
    expect(target).not.toBe("sandbox")
    expect(network.requestConnect).toHaveBeenCalledWith(target)
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })

  it("has no Log out for the dev wallet, which has nothing to disconnect", () => {
    const { panel } = open({ onDisconnect: undefined })
    expect(within(panel()).queryByRole("button", { name: "Log out" })).toBeNull()
  })

  it("shows no banner on mainnet", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    const { panel } = open()
    expect(within(panel()).queryByTestId("account-mode-banner")).toBeNull()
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

  // The app's one bottom sheet (Dec 2026): grabber only, no ×; the backdrop closes it. Log out stays 40px.
  it("rises as the shared bottom sheet on phones, with no × and a 40px Log out", () => {
    open({ size: "mobile" })
    const content = screen.getByTestId("account-panel")
    expect(content).toHaveAttribute("role", "dialog")
    expect(classes(content)).toEqual(expect.arrayContaining(["app-sheet", "fixed", "inset-x-0", "bottom-0"]))
    expect(within(content).queryByRole("button", { name: "Close" })).toBeNull()
    const logOut = within(content).getByRole("button", { name: "Log out" })
    expect(classes(logOut)).toContain("size-10")
    expect(logOut.className).not.toMatch(/(^|\s)bg-brand/)
    expect(within(within(content).getByTestId("account-quick-actions")).getAllByRole("link")).toHaveLength(9)
    fireEvent.pointerDown(screen.getByTestId("account-panel-scrim"))
    fireEvent.click(screen.getByTestId("account-panel-scrim"))
  })
})
