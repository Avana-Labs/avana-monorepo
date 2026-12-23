import type { AnchorHTMLAttributes } from "react"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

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
vi.mock("@/app/lib/network-mode/use-network-menu", () => ({
  useNetworkMenu: () => ({ current: "Ethereum", options: [], select: vi.fn(), switching: false }),
}))
vi.mock("@/app/components/lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("@/app/components/wallet-control", () => ({ WalletControl: () => null }))
vi.mock("@/app/components/site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  DeferredSettingsMenu: () => null,
  NotificationsButton: () => null,
}))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))

import { DesktopHeader } from "@/app/components/site-chrome/desktop-header"
import { ResourceLinkRows } from "@/app/components/site-chrome/resource-links"
import { RESOURCE_LINKS } from "@/app/components/site-chrome/site-links"

const source = (path: string) => readFileSync(resolve(__dirname, path), "utf8")

afterEach(() => cleanup())

describe("desktop header menu", () => {
  it("shows Ask AI as a plain item, like Trade, with no icon or brand colour", () => {
    render(<DesktopHeader isSignedIn={false} />)
    const ask = screen.getByRole("link", { name: "Ask AI" })
    const earn = screen.getByRole("link", { name: "Earn" })
    expect(ask.querySelector("svg")).toBeNull()
    // The brand colour is only in the shared focus ring, never in the text.
    expect(ask.className).not.toMatch(/(^| )(hover:)?(text|bg)-brand/)
    expect(ask.className).toBe(earn.className)
  })

  it("has no More menu", () => {
    render(<DesktopHeader isSignedIn={false} />)
    expect(screen.queryByRole("button", { name: "More" })).toBeNull()
    expect(screen.queryByText("More")).toBeNull()
  })
})

describe("Resources links in Settings", () => {
  it("lists the links in order, each opening in a new tab with an outward arrow", () => {
    render(<ResourceLinkRows />)
    const links = screen.getAllByRole("link")
    expect(links.map((link) => link.textContent)).toEqual(RESOURCE_LINKS.map((item) => item.label))
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank")
      expect(link.querySelector("svg")).not.toBeNull()
    }
    expect(screen.getByRole("link", { name: "Explore" })).toHaveAttribute("href", "https://avana.cc")
  })

  // The desktop gear panel keeps them in Settings; on a phone they sit under the ☰ menu's pages and the "⋯" sheet's
  // slim Settings leaves them out (Josue, 23 Dec).
  it("sits in the gear panel's Settings and under the phone menu's pages", () => {
    const sections = source("../site-chrome/settings-sections.tsx")
    const resources = sections.indexOf('<Section title={t("Resources")}>')
    expect(resources).toBeGreaterThan(-1)
    expect(sections.indexOf("<ResourceLinkRows />")).toBeGreaterThan(resources)
    // Ask AI settings moved to the Ask AI page's right panel.
    expect(sections).not.toContain('<Section title={t("Ask AI")}>')
    expect(source("../site-chrome/settings-menu.tsx")).toMatch(/<SettingsSections \/>/)
    expect(source("../site-chrome/header-more-sheet.tsx")).toMatch(/<SettingsSections slim \/>/)
    expect(source("../mobile-menu.tsx")).toMatch(/<ResourceLinkRows \/>/)
    expect(source("../mobile-menu.tsx")).not.toMatch(/SettingsSections|MORE_MENU_ITEMS|mobile-menu-more/)
  })
})
