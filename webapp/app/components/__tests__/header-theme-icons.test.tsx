import type { AnchorHTMLAttributes } from "react"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { renderToStaticMarkup } from "react-dom/server"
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
vi.mock("@/app/components/lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("@/app/components/wallet-control", () => ({ WalletControl: () => null }))
vi.mock("@/app/components/site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  DeferredMoreMenu: () => null,
  DeferredNetworkPicker: () => null,
  DeferredSettingsMenu: () => null,
  NotificationsButton: () => null,
}))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))

import { Bell, GlobeOutline, Moon, SunMedium } from "@/app/components/icons"
import { MobileMenu } from "@/app/components/mobile-menu"
import { LanguageMenu } from "@/app/components/site-chrome/language-menu"
import { ThemeToggleButton } from "@/app/components/site-chrome/desktop-header"

/** The drawing of an icon (its shapes' geometry), so two renders of the same glyph compare equal. */
function shapesOf(svg: Element | string): string[] {
  const element =
    typeof svg === "string" ? new DOMParser().parseFromString(svg, "image/svg+xml").documentElement : svg
  return [...element.querySelectorAll("path, circle, ellipse")]
    .map((shape) => ["d", "cx", "cy", "r", "rx", "ry"].map((name) => shape.getAttribute(name) ?? "").join("|"))
    .sort()
}

const glyph = (Icon: typeof SunMedium) => shapesOf(renderToStaticMarkup(<Icon />))

afterEach(() => cleanup())

describe("header theme icon follows the theme", () => {
  it("shows a sun in light mode and a crescent moon in dark mode, swapped by CSS only", () => {
    render(<ThemeToggleButton />)
    const button = screen.getByRole("button", { name: "Switch to dark mode" })
    const light = button.querySelector('[data-theme-icon="light"]')!
    const dark = button.querySelector('[data-theme-icon="dark"]')!
    expect(shapesOf(light)).toEqual(glyph(SunMedium))
    expect(shapesOf(dark)).toEqual(glyph(Moon))
    expect(light.getAttribute("class")!.split(" ")).toEqual(expect.arrayContaining(["dark:hidden"]))
    expect(light.getAttribute("class")!.split(" ")).not.toContain("hidden")
    expect(dark.getAttribute("class")!.split(" ")).toEqual(expect.arrayContaining(["hidden", "dark:block"]))
  })

  it("does the same in the phone menu, and uses the plain globe for Language", () => {
    const { container } = render(<MobileMenu initialOpen />)
    const light = container.querySelector('[data-theme-icon="light"]')!
    const dark = container.querySelector('[data-theme-icon="dark"]')!
    expect(shapesOf(light)).toEqual(glyph(SunMedium))
    expect(shapesOf(dark)).toEqual(glyph(Moon))
    expect(light.getAttribute("class")).toMatch(/(^| )dark:hidden( |$)/)
    expect(dark.getAttribute("class")).toMatch(/(^| )hidden( |$)/)
    expect(dark.getAttribute("class")).toMatch(/(^| )dark:block( |$)/)
    expect(shapesOf(container.querySelector("[data-language-icon]")!)).toEqual(glyph(GlobeOutline))
  })
})

describe("header language and notification icons", () => {
  it("draws the language trigger as a plain outline globe", () => {
    render(<LanguageMenu />)
    expect(shapesOf(screen.getByRole("button", { name: "Language" }).querySelector("svg")!)).toEqual(glyph(GlobeOutline))
    const deferred = readFileSync(resolve(__dirname, "../site-chrome/deferred-panels.tsx"), "utf8")
    expect(deferred.match(/<GlobeOutline className="size-\[18px\]" \/>/g)).toHaveLength(2)
  })

  it("draws the bell with straight sides, a base line and a separate clapper", () => {
    expect(glyph(Bell)).toContain("M20.5 18H3.5|||||")
  })
})
