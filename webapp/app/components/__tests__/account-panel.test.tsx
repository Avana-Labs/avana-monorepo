import type { AnchorHTMLAttributes } from "react"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ pathname: "/" }))
const fundTestnetWallet = vi.hoisted(() => vi.fn(async () => undefined))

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
vi.mock("@/app/lib/onboarding/testnet-funding", () => ({ fundTestnetWallet }))

import { AccountPanelMenu } from "@/app/components/site-chrome/account-panel"
import { useAccountPanelSlots } from "@/app/components/site-chrome/account-panel-slots"
import { HEADER_ACTION_TILES } from "@/app/components/site-chrome/header-actions"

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

beforeEach(() => {
  nav.pathname = "/"
  fundTestnetWallet.mockClear()
  // A test network build: Ethereum Sepolia.
  vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("account trigger", () => {
  it("is the avatar and short address with no box, and the Sandbox's chip keeps its frame", () => {
    render(<AccountPanelMenu size="desktop" address={ADDRESS} />)
    const trigger = screen.getByRole("button", { name: `Account: ${SHORT}` })
    expect(trigger).toHaveTextContent(SHORT)
    expect(trigger).toHaveAttribute("title", ADDRESS)
    expect(trigger.className.split(" ").filter((name) => /^(border|bg-)/.test(name))).toEqual([])
    cleanup()
    render(<AccountPanelMenu size="desktop" address={ADDRESS} label="Sandbox" chip sandbox />)
    const chip = screen.getByRole("button", { name: "Account: Sandbox" })
    expect(chip.className.split(" ")).toEqual(expect.arrayContaining(["border", "border-border"]))
  })
})

describe("account panel", () => {
  it("shows the wallet, its actions and the slots the page fills", () => {
    const { panel } = open()
    const content = panel()
    expect(content).toHaveAccessibleName(`Account: ${SHORT}`)
    expect(within(content).getByRole("button", { name: "Settings" })).toBeInTheDocument()
    expect(within(content).getByRole("button", { name: "Disconnect" })).toBeInTheDocument()
    // No close button on desktop: Escape or a click outside closes it, as Settings.
    expect(within(content).queryByRole("button", { name: "Close" })).toBeNull()
    expect(within(content).getByRole("button", { name: "Get test funds" })).toBeInTheDocument()
    expect(within(content).getByRole("link", { name: "View portfolio" })).toHaveAttribute("href", "/dashboard")
    expect(within(content).getByRole("heading", { level: 3 })).toHaveTextContent("Recent activity")
    expect(within(content).getByRole("link", { name: "View all activity" })).toHaveAttribute(
      "href",
      "/dashboard#dashboard-activity",
    )
    expect(shownSlots.map((slot) => slot.kind).sort()).toEqual(["activity", "value"])
    for (const slot of shownSlots) expect(content.contains(slot.element)).toBe(true)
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

  it("asks the faucet for test funds on a test network", async () => {
    const { panel } = open()
    fireEvent.click(within(panel()).getByRole("button", { name: "Get test funds" }))
    await vi.waitFor(() => expect(fundTestnetWallet).toHaveBeenCalledWith(ADDRESS))
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })

  it("offers Deposit off the testnet", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    const { panel } = open()
    const deposit = within(panel()).getByRole("link", { name: "Deposit" })
    expect(deposit).toHaveAttribute("href", HEADER_ACTION_TILES.find((tile) => tile.label === "Deposit")?.href)
    expect(within(panel()).queryByRole("button", { name: "Get test funds" })).toBeNull()
  })

  it("opens the Sandbox's simulated wallet with Deposit and nothing to disconnect", () => {
    const { panel } = open({ label: "Sandbox", chip: true, sandbox: true, onDisconnect: undefined })
    expect(within(panel()).queryByRole("button", { name: "Disconnect" })).toBeNull()
    expect(within(panel()).getByRole("link", { name: "Deposit" })).toBeInTheDocument()
    expect(panel()).toHaveTextContent("Sandbox")
  })

  it("closes on a page change", () => {
    const { view } = open()
    expect(screen.getByTestId("account-panel")).toBeInTheDocument()
    nav.pathname = "/dashboard"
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
    expect(content.className.split(" ")).toEqual(expect.arrayContaining(["fixed", "inset-0"]))
    for (const name of ["Close", "Settings", "Disconnect"]) {
      const button = within(content).getByRole("button", { name })
      expect(button.className.split(" ")).toContain("size-10")
      expect(button.className).not.toMatch(/(^|\s)bg-brand/)
    }
    fireEvent.click(within(content).getByRole("button", { name: "Close" }))
    expect(screen.queryByTestId("account-panel")).toBeNull()
  })
})
