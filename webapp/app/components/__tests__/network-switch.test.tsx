import type { AnchorHTMLAttributes, ReactNode } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const switchTo = vi.hoisted(() => vi.fn())
vi.mock("@/app/lib/network-mode/use-switch-network-mode", () => ({ useSwitchNetworkMode: () => ({ switchTo, retry: vi.fn() }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ isSignedIn: false }), useHydrated: () => true }))
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => (
    <a {...props} />
  ),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/components/lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("@/app/components/wallet-control", () => ({ WalletControl: () => null }))
vi.mock("@/app/components/site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  DeferredSettingsMenu: () => null,
  NotificationsButton: () => null,
}))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))

import { HeaderMoreSheet } from "@/app/components/site-chrome/header-more-sheet"
import { HEADER_SEARCH_FIELD_CLASS } from "@/app/components/search-trigger"
import { DesktopHeader } from "@/app/components/site-chrome/desktop-header"
import { NetworkModeSwitch, networkSwitchTabs, SWITCH_CHAIN_MODE } from "@/app/components/site-chrome/network-switch"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import { availableNetworkModes, type NetworkModeId } from "@/app/lib/network-mode/modes"

const inMode = (mode: NetworkModeId, children: ReactNode) => <NetworkModeProvider mode={mode}>{children}</NetworkModeProvider>

afterEach(() => {
  cleanup()
  switchTo.mockReset()
  vi.unstubAllEnvs()
})

describe("network switch tabs", () => {
  it("are Sandbox and Sepolia, the chain mode the one constant names, taken from the build's network-mode list", () => {
    expect(SWITCH_CHAIN_MODE).toBe("ethereum-sepolia")
    expect(availableNetworkModes().map((mode) => mode.id)).toContain(SWITCH_CHAIN_MODE)
    expect(networkSwitchTabs().map((tab) => tab.label)).toEqual(["Sandbox", "Sepolia"])
    expect(networkSwitchTabs().map((tab) => tab.icon)).toEqual(["/avana-icon-32.png", "/asset-icons/w128/eth.webp?v=5"])
  })

  it("are Sandbox and Sepolia in the Sepolia build and in a hosted one, neither listing Anvil", () => {
    for (const hosted of ["", "1"]) {
      vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", hosted)
      vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
      expect(networkSwitchTabs().map((tab) => [tab.id, tab.label])).toEqual([
        ["sandbox", "Sandbox"],
        ["ethereum-sepolia", "Sepolia"],
      ])
      expect(availableNetworkModes().map((mode) => mode.id)).not.toContain("anvil")
    }
  })

  it("offer Anvil only in a developer build on the local chain, its one deployment", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    expect(networkSwitchTabs().map((tab) => [tab.id, tab.label])).toEqual([
      ["sandbox", "Sandbox"],
      ["anvil", "Anvil"],
    ])
  })

  it("name the chain mode on screen when it isn't the constant's, so the active network is always a tab", () => {
    expect(networkSwitchTabs("ethereum-sepolia").map((tab) => tab.label)).toEqual(["Sandbox", "Sepolia"])
  })
})

describe("network switch", () => {
  it("marks the current mode and switches in place to the other tab", () => {
    render(inMode("sandbox", <NetworkModeSwitch />))
    expect(screen.getByRole("radiogroup", { name: "Network" })).toBeInTheDocument()
    const sandbox = screen.getByRole("radio", { name: "Sandbox" })
    const sepolia = screen.getByRole("radio", { name: "Sepolia" })
    expect(sandbox).toHaveAttribute("aria-checked", "true")
    expect(sepolia).toHaveAttribute("aria-checked", "false")
    fireEvent.click(sandbox)
    expect(switchTo).not.toHaveBeenCalled()
    fireEvent.click(sepolia)
    expect(switchTo).toHaveBeenCalledWith("ethereum-sepolia")
  })

  it("is one Tab stop: the arrows move between the two networks", () => {
    render(inMode("sandbox", <NetworkModeSwitch />))
    const [sandbox, sepolia] = screen.getAllByRole("radio")
    expect([sandbox!.tabIndex, sepolia!.tabIndex]).toEqual([0, -1])
    sandbox!.focus()
    fireEvent.keyDown(sandbox!, { key: "ArrowRight" })
    expect(sepolia).toHaveFocus()
    fireEvent.keyDown(sepolia!, { key: "ArrowRight" })
    expect(sandbox).toHaveFocus()
    expect(switchTo).not.toHaveBeenCalled()
  })

  // H14: the black active block looked heavy. The track takes the search field's grey, the active tab a raised pill.
  it("fills the active tab with an Avana-cyan pill and white text on the search field's round grey track", () => {
    render(inMode("ethereum-sepolia", <NetworkModeSwitch />))
    const track = screen.getByRole("radiogroup", { name: "Network" }).className.split(" ")
    for (const name of ["bg-input", "border-border"]) {
      expect(HEADER_SEARCH_FIELD_CLASS.split(" ")).toContain(name)
      expect(track).toContain(name)
    }
    // A round track whose pill leaves only a barely-there gap.
    expect(track).toEqual(expect.arrayContaining(["rounded-full", "p-px"]))
    const [sandbox, sepolia] = screen.getAllByRole("radio")
    expect(sandbox!.className).toBe(sepolia!.className)
    expect(sepolia!.className.split(" ")).toEqual(
      expect.arrayContaining([
        // A muted label on the inactive tab; white on the cyan pill of the active one.
        "text-muted-foreground",
        "rounded-full",
        "aria-checked:bg-brand",
        "aria-checked:text-white",
        "w-[34px]",
        "min-[1440px]:w-[88px]",
      ]),
    )
    expect(sepolia!.className).not.toMatch(/(^| )(\S+:)?(bg-foreground|text-background)( |$)/)
    // Each tab's icon is a bare mark with no circle: Avana's image for Sandbox, Ethereum's glyph for Sepolia.
    expect(sandbox!.querySelector("img")?.className).not.toMatch(/rounded-full/)
    expect(sepolia!.querySelector("svg")).not.toBeNull()
  })

  it("renders nothing with the network-mode rollout off", () => {
    const { container } = render(<NetworkModeSwitch />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe("desktop header across a switch", () => {
  /** Everything before the nav, with the one attribute a switch may change taken out. */
  function beforeNav(container: HTMLElement): string {
    const nav = container.querySelector('nav[aria-label="Primary"]')!
    const before: string[] = []
    for (const node of [...nav.parentElement!.children]) {
      if (node === nav) break
      const copy = node.cloneNode(true) as Element
      for (const marked of copy.querySelectorAll("[aria-checked]")) for (const mark of ["aria-checked", "tabindex"]) marked.removeAttribute(mark)
      before.push(copy.outerHTML)
    }
    return before.join("")
  }

  it("keeps the logo and the switch identical, with no divider after them, so the nav's left edge can't move", () => {
    const sandbox = render(inMode("sandbox", <DesktopHeader isSignedIn={false} />))
    const sandboxMarkup = beforeNav(sandbox.container)
    cleanup()
    const sepolia = render(inMode("ethereum-sepolia", <DesktopHeader isSignedIn={false} />))
    expect(beforeNav(sepolia.container)).toBe(sandboxMarkup)
    // H14: only the logo link and the switch's wrapper come before the nav; the divider after the switch is gone.
    const nav = sepolia.container.querySelector('nav[aria-label="Primary"]')!
    const row = [...nav.parentElement!.children]
    const before = row.slice(0, row.indexOf(nav))
    expect(before.map((node) => node.tagName)).toEqual(["A", "DIV"])
    expect(before[1]).toHaveAttribute("data-header-network")
    const group = screen.getByRole("radiogroup", { name: "Network" })
    expect(group.className.split(" ")).toEqual(expect.arrayContaining(["h-8", "shrink-0"]))
    for (const tab of screen.getAllByRole("radio")) {
      expect(tab.className.split(" ")).toEqual(expect.arrayContaining(["shrink-0", "w-[34px]", "min-[1440px]:w-[88px]"]))
    }
    expect(screen.queryByRole("button", { name: "Network" })).toBeNull()
  })
})

// Josue, 23 Dec (after pro.aave.com): the phone's network switch lives in the header's "⋯" sheet, not the menu.
describe("phone ⋯ sheet", () => {
  it("shows the same two tabs in the Network row, with no list of networks", () => {
    render(inMode("sandbox", <HeaderMoreSheet initialOpen />))
    const container = document.body
    const row = container.querySelector("[data-network-row]")!
    const tabs = [...row.querySelectorAll('[role="radio"]')]
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Sandbox", "Sepolia"])
    expect(tabs.every((tab) => tab.className.split(" ").includes("w-[88px]"))).toBe(true)
    expect(container.textContent).not.toContain("Ethereum Sepolia")
  })
})
