import type { AnchorHTMLAttributes } from "react"
import { createRequire } from "node:module"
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
vi.mock("@/app/components/lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("@/app/components/wallet-control", () => ({ WalletControl: () => null }))
vi.mock("@/app/components/site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  DeferredNetworkPicker: () => null,
  DeferredSettingsMenu: () => null,
  NotificationsButton: () => null,
}))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))

import { Bell } from "@/app/components/icons"
import { MobileMenu } from "@/app/components/mobile-menu"
import { SearchTrigger } from "@/app/components/search-trigger"
import { HEADER_ICON_BUTTON_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { IconTrigger } from "@/app/components/site-chrome/chrome-triggers"
import { ThemeToggleButton } from "@/app/components/site-chrome/desktop-header"

const classes = HEADER_ICON_BUTTON_CLASS.split(" ")
/** A class that moves something (scale, rotate, animation, transform origin). */
const isMotion = (name: string) => /(^|:)-?(scale|rotate|animate|origin)-/.test(name)

afterEach(() => cleanup())

describe("header icon buttons", () => {
  it("never draw a box behind the icon", () => {
    expect(classes.filter((name) => /(^|:)bg-/.test(name))).toEqual([])
  })

  it("turn the icon cyan on hover, on keyboard focus (with the ring) and while their panel is open", () => {
    expect(classes).toEqual(
      expect.arrayContaining([
        "text-muted-foreground",
        "hover:text-brand",
        "focus-visible:text-brand",
        "focus-visible:ring-2",
        "data-[state=open]:text-brand",
        "aria-expanded:text-brand",
      ]),
    )
  })

  it("move the icon for 200ms ease-out on hover: a grow, the bell's wiggle, the gear's turn", () => {
    expect(classes).toEqual(
      expect.arrayContaining([
        "[&_svg]:transition-transform",
        "[&_svg]:duration-200",
        "[&_svg]:ease-out",
        "motion-safe:[&_svg]:hover:scale-[1.08]",
        "motion-safe:[&_svg]:hover:data-[header-trigger=notifications]:animate-icon-wiggle",
        "motion-safe:[&_svg]:hover:data-[header-trigger=settings]:rotate-[60deg]",
      ]),
    )
    const tailwind = createRequire(import.meta.url)(resolve(__dirname, "../../../tailwind.config.js"))
    expect(tailwind.theme.extend.animation["icon-wiggle"]).toBe("icon-wiggle 0.2s ease-out")
    expect(Object.keys(tailwind.theme.extend.keyframes)).toContain("icon-wiggle")
  })

  it("keep still under reduced motion: every motion class is motion-safe", () => {
    expect(classes.filter(isMotion).filter((name) => !name.startsWith("motion-safe:"))).toEqual([])
  })

  it("apply to the search icon, the bell, the theme button and the panel triggers", () => {
    render(
      <>
        <SearchTrigger iconOnly tone="header" />
        <IconTrigger label="Notifications" data-header-trigger="notifications">
          <Bell />
        </IconTrigger>
        <ThemeToggleButton />
      </>,
    )
    for (const name of ["Explore Avana", "Notifications", "Switch to dark mode"]) {
      expect(screen.getByRole("button", { name }).className.split(" ")).toEqual(expect.arrayContaining(classes))
    }
    const theme = screen.getByRole("button", { name: "Switch to dark mode" })
    expect(theme.querySelector('[data-theme-icon="light"]')!.getAttribute("class")).toContain(
      "motion-safe:group-hover/theme:rotate-45",
    )
  })
})

describe("phone menu rows", () => {
  it("keep their cyan icons boxless and move them only when motion is allowed", () => {
    const { container } = render(<MobileMenu initialOpen />)
    const icons = [...container.querySelectorAll("ul button svg, ul div svg")]
    expect(icons.length).toBeGreaterThan(4)
    for (const icon of icons) {
      const names = (icon.getAttribute("class") ?? "").split(" ")
      expect(names.filter((name) => /(^|:)bg-/.test(name))).toEqual([])
      expect(names.filter(isMotion).filter((name) => !name.startsWith("motion-safe:") && name !== "origin-top")).toEqual(
        [],
      )
    }
    const bell = icons.find((icon) => icon.getAttribute("class")?.includes("animate-icon-wiggle"))
    expect(bell?.getAttribute("class")).toContain("motion-safe:group-hover/row:animate-icon-wiggle")
  })
})
