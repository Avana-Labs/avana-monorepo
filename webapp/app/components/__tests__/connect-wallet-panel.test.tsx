import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const wagmi = vi.hoisted(() => ({
  connectors: [] as unknown[],
  recentId: null as string | null,
  connectAsync: vi.fn(),
}))

vi.mock("wagmi", () => ({
  useConnectors: () => wagmi.connectors,
  useConfig: () => ({ storage: { getItem: async () => wagmi.recentId } }),
  useConnect: () => ({ connectAsync: wagmi.connectAsync }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import { ConnectWalletPanel, connectWalletRows } from "@/app/components/site-chrome/connect-wallet-panel"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"

const ICON = "data:image/svg+xml,%3Csvg%2F%3E"
/** wagmi's connectors as the app's config builds them, with two browser wallets that announced themselves. */
const CONNECTORS = [
  { uid: "1", id: "metaMask", name: "MetaMask", type: "injected" },
  { uid: "2", id: "coinbaseWalletSDK", name: "Coinbase Wallet", type: "coinbaseWallet" },
  { uid: "3", id: "walletConnect", name: "WalletConnect", type: "walletConnect" },
  { uid: "4", id: "app.phantom", name: "Phantom", type: "injected", icon: ICON },
  { uid: "5", id: "io.metamask", name: "MetaMask", type: "injected", icon: ICON },
]

function renderPanel(variant: "popover" | "sheet" = "popover") {
  const onOpenChange = vi.fn()
  const onOtherWallets = vi.fn()
  render(
    <ConnectWalletPanel variant={variant} open onOpenChange={onOpenChange} onOtherWallets={onOtherWallets}>
      <button type="button">Connect</button>
    </ConnectWalletPanel>,
  )
  return { onOpenChange, onOtherWallets, panel: screen.getByTestId("connect-wallet-panel") }
}

/** Lets the recent connector's storage read land. */
const settle = () => act(async () => {})

beforeEach(() => {
  wagmi.connectors = CONNECTORS
  wagmi.recentId = "metaMask"
  wagmi.connectAsync.mockReset()
})
afterEach(cleanup)

describe("connect a wallet rows", () => {
  it("lists only the browser wallets that announced themselves, the one used last first", () => {
    const rows = connectWalletRows(CONNECTORS as never, "metaMask")
    expect(rows.map((row) => [row.connector.id, row.tag])).toEqual([
      ["io.metamask", "recent"],
      ["app.phantom", "detected"],
    ])
    expect(connectWalletRows(CONNECTORS as never, null).map((row) => row.tag)).toEqual(["detected", "detected"])
  })
})

describe("connect a wallet panel", () => {
  it("shows the title, the wallets with their tags, Other wallets and the terms", async () => {
    const { panel, onOtherWallets } = renderPanel()
    await settle()
    expect(panel).toHaveAccessibleName("Connect a wallet")
    const rows = within(within(panel).getByTestId("connect-wallet-rows")).getAllByRole("button")
    expect(rows.map((row) => row.textContent)).toEqual(["MetaMaskRecent", "PhantomDetected", "Other wallets"])
    expect(within(panel).getByRole("link", { name: "Terms & Conditions" })).toHaveAttribute("href", AVANA_EXTERNAL_LINKS.terms)
    expect(within(panel).getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", AVANA_EXTERNAL_LINKS.privacy)
    fireEvent.click(rows[2]!)
    expect(onOtherWallets).toHaveBeenCalledTimes(1)
  })

  it("connects the picked wallet through its connector and closes once it lands", async () => {
    wagmi.connectAsync.mockResolvedValue({ accounts: [] })
    const { panel, onOpenChange } = renderPanel()
    await settle()
    fireEvent.click(within(panel).getByRole("button", { name: /Phantom/ }))
    expect(wagmi.connectAsync).toHaveBeenCalledWith({ connector: CONNECTORS[3] })
    expect(within(panel).getByRole("button", { name: /Phantom/ })).toHaveTextContent("Connecting…")
    await settle()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("says nothing when the wallet declines, and names a failed connection", async () => {
    wagmi.connectAsync.mockRejectedValueOnce(Object.assign(new Error("User rejected the request."), { code: 4001 }))
    const { panel } = renderPanel()
    await settle()
    fireEvent.click(within(panel).getByRole("button", { name: /Phantom/ }))
    await settle()
    expect(panel).not.toHaveTextContent("Connection failed")
    expect(within(panel).getByRole("button", { name: /Phantom/ })).toHaveTextContent("Detected")

    wagmi.connectAsync.mockRejectedValueOnce(new Error("Provider not found."))
    fireEvent.click(within(panel).getByRole("button", { name: /Phantom/ }))
    await settle()
    expect(within(panel).getByRole("button", { name: /Phantom/ })).toHaveTextContent("Connection failed")
  })

  it("opens as the header's panel on desktop, with the Notifications panel's close button", async () => {
    const { panel, onOpenChange } = renderPanel("popover")
    await settle()
    expect(panel.className.split(" ")).toEqual(expect.arrayContaining(["w-[340px]", "rounded-b-lg"]))
    const close = within(panel).getByRole("button", { name: "Close" })
    expect(close.className.split(" ")).toContain("size-7")
    fireEvent.click(close)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  // C46 (Josue 7 Dec 2026): Get started's Connect panel rises as a bottom sheet like Settings, not a full page.
  it("rises as a bottom sheet on phones, closed by a plain 44px ×", async () => {
    const { panel } = renderPanel("sheet")
    await settle()
    expect(panel).toHaveAttribute("role", "dialog")
    expect(panel.className.split(" ")).toEqual(
      expect.arrayContaining(["header-sheet", "fixed", "inset-x-0", "bottom-0", "overflow-y-auto"]),
    )
    const close = within(panel).getByRole("button", { name: "Close" })
    expect(close.className.split(" ")).toEqual(expect.arrayContaining(["size-11", "text-foreground"]))
    expect(close.className).not.toMatch(/(^|\s)bg-brand/)
  })
})
