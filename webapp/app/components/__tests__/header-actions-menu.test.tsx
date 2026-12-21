import type { AnchorHTMLAttributes } from "react"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render } from "@testing-library/react"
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
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))

import { ActionIcon } from "@/app/components/action-icon"
import { MobileMenu } from "@/app/components/mobile-menu"
import { HEADER_ICON_BUTTON_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { QUICK_ACTIONS } from "@/app/components/site-chrome/header-actions"
import { isValidAction } from "@/app/lib/action-system/contracts"
import { parseUmbrellaTab } from "@/app/lib/umbrella/tab-param"

const source = (path: string) => readFileSync(resolve(__dirname, path), "utf8")

afterEach(() => cleanup())

// H16: the wallet panel's nine Quick actions, with the links the retired header panel (M20) gave the same actions.
describe("quick actions list", () => {
  it("lists nine actions in the panel's order, each with its existing link and icon", () => {
    expect(QUICK_ACTIONS.map(({ label, icon, href }) => [label, icon, href])).toEqual([
      ["Deposit", "deposit", "/actions/lend/deposit"],
      ["Withdraw", "withdraw", "/actions/lend/withdraw"],
      ["Borrow", "borrow", "/actions/borrow/borrow"],
      ["Repay", "repay", "/actions/borrow/repay"],
      ["Loop", "loop", "/actions/loop/loop"],
      ["Swap", "swap", "/swap"],
      ["Pledge LP", "pledge", "/actions/borrow/supply"],
      ["Stake", "stake", "/umbrella?tab=stake"],
      ["Rewards", "claim", "/rewards"],
    ])
  })

  it("opens only flows that already exist, with labels of two words at most", () => {
    for (const { label, href } of QUICK_ACTIONS) {
      expect(label.split(" ").length, label).toBeLessThanOrEqual(2)
      const action = /^\/actions\/([^/?]+)\/([^/?]+)$/.exec(href)
      const umbrella = /^\/umbrella\?tab=([a-z]+)$/.exec(href)
      if (action) expect(isValidAction(action[1] ?? "", action[2] ?? ""), href).toBe(true)
      else if (umbrella) expect(parseUmbrellaTab(umbrella[1]), href).toBe(umbrella[1])
      else expect(existsSync(resolve(__dirname, `../..${href}/page.tsx`)), href).toBe(true)
    }
  })

  it("draws every card with one of ActionIcon's icons", () => {
    for (const { icon } of QUICK_ACTIONS) {
      const { container } = render(<ActionIcon label={icon} />)
      expect(container.querySelector("svg"), icon).not.toBeNull()
      cleanup()
    }
  })
})

describe("retired header Quick actions", () => {
  it("leaves the header with no Quick actions icon or panel", () => {
    expect(source("../site-chrome/desktop-header.tsx")).not.toMatch(/ActionsMenu/)
    expect(source("../site-chrome/deferred-panels.tsx")).not.toMatch(/actions-menu|QuickActionsIcon/)
    expect(existsSync(resolve(__dirname, "../site-chrome/actions-menu.tsx"))).toBe(false)
    expect(existsSync(resolve(__dirname, "../site-chrome/quick-actions-icon.tsx"))).toBe(false)
    expect(HEADER_ICON_BUTTON_CLASS).not.toMatch(/header-trigger=actions/)
  })

  it("leaves the phone menu without its action groups, keeping its page links", () => {
    const { container } = render(<MobileMenu initialOpen />)
    expect(container.querySelector('[data-testid="mobile-menu-actions"]')).toBeNull()
    const hrefs = [...container.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "")
    expect(hrefs.length).toBeGreaterThan(0)
    expect(hrefs.filter((href) => href.startsWith("/actions/") || href.startsWith("/umbrella?tab="))).toEqual([])
  })
})

// AN-11: Portfolio's Activity rail and the account panel read one source of rows, so they name every action alike.
describe("activity rows source", () => {
  it("is shared by Portfolio's rail and the account panel", () => {
    expect(source("../../portfolio-2/activity-rail.tsx")).toMatch(/const \{ rows[^}]*\} = useSessionActivityRows\(\)/)
    expect(source("../account-panel-data.tsx")).toMatch(/useSessionActivityRows\(\)/)
  })
})
