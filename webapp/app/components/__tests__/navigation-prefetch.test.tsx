import type { AnchorHTMLAttributes } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Header } from "../header"
import { MobileMenu } from "../mobile-menu"
import { shouldPrefetchNavigation } from "../navigation-prefetch"
import { HEADER_NAV_LINKS, MORE_MENU_ITEMS } from "../site-chrome/site-links"

const session = vi.hoisted(() => ({ isSignedIn: false }))
const route = vi.hoisted(() => ({ pathname: "/" }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => session, useHydrated: () => true }))
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean | "auto" }) => (
    <a {...props} data-prefetch={String(prefetch)} />
  ),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("../ask-assistant-trigger", () => ({ AskAssistantTrigger: () => null }))
vi.mock("../lazy-mobile-menu", () => ({ LazyMobileMenu: () => null }))
vi.mock("../lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("../wallet-control", () => ({ WalletControl: () => null }))
vi.mock("../site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  DeferredMoreMenu: () => null,
  DeferredNetworkPicker: () => null,
  DeferredSettingsMenu: () => null,
  NotificationsButton: () => null,
}))
vi.mock("../theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("../display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "en", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))

afterEach(() => {
  cleanup()
  route.pathname = "/"
})

// Josue, 2 Dec 2026: the phone menu carries what the desktop header has, in a clean structure.
it("shows the desktop header's items in order, the You rows, and every More item", () => {
  const { container } = render(<MobileMenu initialOpen />)
  expect([...container.querySelectorAll("ol a")].map((link) => link.getAttribute("href"))).toEqual(
    HEADER_NAV_LINKS.map((link) => link.href),
  )
  const rows = [...container.querySelectorAll("ul button")].map((row) => row.textContent ?? "")
  expect(rows.findIndex((row) => row.startsWith("Network"))).toBe(
    rows.findIndex((row) => row.startsWith("Notifications")) + 1,
  )
  const more = [...container.querySelectorAll('[data-testid="mobile-menu-more"] li')].map((item) => item.textContent)
  expect(more).toEqual([...MORE_MENU_ITEMS.map((item) => item.label), "Help Center", "Security & privacy"])
})

it("keeps the lazy menu open on its first tap and closes it after navigation", () => {
  const { container, rerender } = render(<MobileMenu initialOpen />)
  expect(container.querySelector('[role="dialog"]')).not.toBeNull()
  route.pathname = "/lend"
  rerender(<MobileMenu initialOpen />)
  expect(container.querySelector('[role="dialog"]')).toBeNull()
})

describe.each([false, true])("navigation prefetch with signed-in=%s", (isSignedIn) => {
  it.each(["desktop", "mobile"])("warms full product routes only for signed-in %s users", (surface) => {
    session.isSignedIn = isSignedIn
    const { container } = render(surface === "desktop" ? <Header /> : <MobileMenu initialOpen />)
    for (const href of ["/borrow", "/lend", "/dashboard"]) {
      const links = container.querySelectorAll(`a[href="${href}"]`)
      expect(links.length).toBeGreaterThan(0)
      for (const link of links) {
        expect(link).toHaveAttribute("data-prefetch", shouldPrefetchNavigation(href, isSignedIn) ? "auto" : "false")
      }
    }
  })
})
