import type { AnchorHTMLAttributes } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Header } from "../header"
import { MobileMenu } from "../mobile-menu"
import { shouldPrefetchNavigation } from "../navigation-prefetch"
import { HEADER_NAV_LINKS } from "../site-chrome/site-links"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"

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

// Josue, 2 Dec 2026: the phone menu carries what the desktop header has, in a clean structure. Its More group is
// gone: those links are in the Settings sheet, as in the desktop gear panel.
it("shows the desktop header's items in order and the You rows, with no More group", () => {
  const { container } = render(
    <NetworkModeProvider mode="sandbox">
      <MobileMenu initialOpen />
    </NetworkModeProvider>,
  )
  expect([...container.querySelectorAll("ol a")].map((link) => link.getAttribute("href"))).toEqual(
    HEADER_NAV_LINKS.map((link) => link.href),
  )
  // The pages only (Josue, 23 Dec): Notifications, Network, theme, Language, Currency and Settings are in the "⋯"
  // sheet; the reference links sit small under the pages.
  for (const label of ["Notifications", "Network", "Dark Mode", "Language", "Currency", "Settings"]) {
    expect(container.querySelector("ol")!.textContent).not.toContain(label)
  }
  expect(container.querySelector("button[type='button']:not([aria-label])")).toBeNull()
  expect(container.querySelector('[data-testid="mobile-menu-more"]')).toBeNull()
  expect(container.querySelector("[data-mobile-menu-resources]")!.textContent).toContain("Contract addresses")
})

it("keeps the lazy menu open on its first tap and closes it after navigation", () => {
  const { container, rerender } = render(<MobileMenu initialOpen />)
  expect(container.querySelector('[role="dialog"]')).not.toBeNull()
  route.pathname = "/earn"
  rerender(<MobileMenu initialOpen />)
  expect(container.querySelector('[role="dialog"]')).toBeNull()
})

describe.each([false, true])("navigation prefetch with signed-in=%s", (isSignedIn) => {
  it.each(["desktop", "mobile"])("warms full product routes only for signed-in %s users", (surface) => {
    session.isSignedIn = isSignedIn
    const { container } = render(surface === "desktop" ? <Header /> : <MobileMenu initialOpen />)
    for (const href of ["/borrow", "/earn", "/portfolio"]) {
      const links = container.querySelectorAll(`a[href="${href}"]`)
      expect(links.length).toBeGreaterThan(0)
      for (const link of links) {
        expect(link).toHaveAttribute("data-prefetch", shouldPrefetchNavigation(href, isSignedIn) ? "auto" : "false")
      }
    }
  })
})
