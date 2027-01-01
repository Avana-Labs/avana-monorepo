import type { AnchorHTMLAttributes } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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
vi.mock("@/app/lib/network-mode/use-network-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/use-network-menu")>()),
  useNetworkMenu: () => ({ options: [], current: "sandbox", switching: false, select: network.select }),
}))
vi.mock("@/app/lib/network-mode/try-testnet", () => ({ requestConnectAfterSwitch: network.requestConnect }))

import { AccountPanelMenu } from "@/app/components/site-chrome/account-panel"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { useAccountPanelSlots } from "@/app/components/site-chrome/account-panel-slots"

/** A made-up wallet: these tests never touch a real one. */
const ADDRESS = "0x1111222233334444555566667777888899990000"

let shownSlots: ReturnType<typeof useAccountPanelSlots> = []
function SlotProbe() {
  shownSlots = useAccountPanelSlots()
  return null
}

function open(props: Partial<Parameters<typeof AccountPanelMenu>[0]> = {}) {
  const onDisconnect = vi.fn()
  // The panel's Settings load on their own and read the display preferences, as they do in the app.
  const view = render(
    <DisplayPreferencesProvider>
      <SlotProbe />
      <AccountPanelMenu size="desktop" address={ADDRESS} initialOpen onDisconnect={onDisconnect} {...props} />
    </DisplayPreferencesProvider>,
  )
  return { onDisconnect, view, panel: () => screen.getByTestId("account-panel") }
}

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

describe("account panel", () => {

  it("logs a chain wallet out by disconnecting it, and closes", () => {
    const { panel, onDisconnect } = open()
    fireEvent.click(within(panel()).getByRole("button", { name: "Log out" }))
    expect(onDisconnect).toHaveBeenCalledTimes(1)
    expect(network.select).not.toHaveBeenCalled()
    expect(screen.queryByTestId("account-panel")).toBeNull()
    expect(shownSlots).toEqual([])
  })

  it("copies the full address", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    const { panel } = open()
    fireEvent.click(within(panel()).getByRole("button", { name: `Copy address ${ADDRESS}` }))
    expect(writeText).toHaveBeenCalledWith(ADDRESS)
    // The Settings under the value may bring their own status line, so the copy's is found by its word.
    expect(await within(panel()).findByText("Copied")).toHaveAttribute("role", "status")
  })

  it("draws its Settings once they load", async () => {
    const { panel } = open()
    expect((await within(panel()).findAllByText("Account", {}, { timeout: 5000 })).length).toBeGreaterThan(0)
  })
})
