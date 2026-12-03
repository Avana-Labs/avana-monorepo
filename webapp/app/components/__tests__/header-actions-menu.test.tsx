import type { AnchorHTMLAttributes } from "react"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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
import { ActionsMenu } from "@/app/components/site-chrome/actions-menu"
import { HEADER_ICON_BUTTON_CLASS, HEADER_PANEL_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { HEADER_ACTION_GROUPS, HEADER_ACTION_TILES } from "@/app/components/site-chrome/header-actions"
import { isValidAction } from "@/app/lib/action-system/contracts"
import { parseUmbrellaTab } from "@/app/lib/umbrella/tab-param"

const ORDER = [
  "Deposit",
  "Borrow",
  "Withdraw",
  "Pledge LP",
  "Remove collateral",
  "Repay",
  "Collect fees",
  "Open loop",
  "Deleverage",
  "Close loop",
  "Swap",
  "Stake",
  "Cooldown",
  "Unstake",
  "Claim rewards",
  "Redeem points",
]
const ALL = [...HEADER_ACTION_TILES, ...HEADER_ACTION_GROUPS.flatMap((group) => group.actions)]
const source = (path: string) => readFileSync(resolve(__dirname, path), "utf8")

afterEach(() => cleanup())

describe("header actions list", () => {
  it("has the Deposit and Borrow tiles, then the actions by product", () => {
    expect(HEADER_ACTION_TILES.map((tile) => tile.label)).toEqual(["Deposit", "Borrow"])
    expect(HEADER_ACTION_GROUPS.map((group) => group.label)).toEqual(["Earn", "Borrow", "Loop", "Trade", "Umbrella", "Rewards"])
    expect(ALL.map((action) => action.label)).toEqual(ORDER)
  })

  it("opens only flows that already exist", () => {
    for (const { href } of ALL) {
      const action = /^\/actions\/([^/?]+)\/([^/?]+)$/.exec(href)
      const umbrella = /^\/umbrella\?tab=([a-z]+)$/.exec(href)
      if (action) expect(isValidAction(action[1]!, action[2]!), href).toBe(true)
      else if (umbrella) expect(parseUmbrellaTab(umbrella[1]), href).toBe(umbrella[1])
      else expect(href).toBe("/swap")
    }
    expect(HEADER_ACTION_GROUPS.find((group) => group.label === "Umbrella")?.actions.map((a) => a.href)).toEqual([
      "/umbrella?tab=stake",
      "/umbrella?tab=cooldown",
      "/umbrella?tab=unstake",
      "/umbrella?tab=claim",
    ])
  })

  it("draws every entry with one of ActionIcon's icons", () => {
    for (const { icon } of ALL) {
      const { container } = render(<ActionIcon label={icon} />)
      expect(container.querySelector("svg"), icon).not.toBeNull()
      cleanup()
    }
  })
})

describe("header actions menu", () => {
  it("is a header icon button named Quick actions", () => {
    render(<ActionsMenu />)
    const trigger = screen.getByRole("button", { name: "Quick actions" })
    expect(trigger).toHaveAttribute("data-header-trigger", "actions")
    expect(trigger.className.split(" ")).toEqual(expect.arrayContaining(HEADER_ICON_BUTTON_CLASS.split(" ")))
  })

  // H12 (Josue: "impress me"): a 2x2 grid that fills square by square, and turns into a diamond while open.
  it("draws a 2x2 grid that fills clockwise from the top left on hover, 40ms apart", () => {
    expect(HEADER_ICON_BUTTON_CLASS.split(" ")).toEqual(
      expect.arrayContaining(["group/hicon", "motion-safe:[&_svg]:hover:data-[header-trigger=actions]:scale-100"]),
    )
    render(<ActionsMenu />)
    const icon = screen.getByRole("button", { name: "Quick actions" }).querySelector("[data-quick-actions-icon]")!
    expect(icon.getAttribute("stroke-width")).toBe("1.5")
    expect(icon.getAttribute("class")).toContain("size-[18px]")
    const squares = [...icon.querySelectorAll("rect")]
    expect(squares.map((square) => `${square.getAttribute("x")},${square.getAttribute("y")}`)).toEqual([
      "3.5,3.5",
      "13.5,3.5",
      "13.5,13.5",
      "3.5,13.5",
    ])
    expect(squares.map((square) => square.getAttribute("class")!.match(/delay-(?:0|\[\d+ms\])/)?.[0])).toEqual([
      "delay-0",
      "delay-[40ms]",
      "delay-[80ms]",
      "delay-[120ms]",
    ])
    for (const square of squares) {
      expect(square.getAttribute("class")).toContain("motion-safe:group-hover/hicon:fill-current")
    }
  })

  it("turns into a filled diamond while the menu is open, and only changes colour under reduced motion", () => {
    render(<ActionsMenu initialOpen />)
    const trigger = screen.getByRole("button", { name: "Quick actions" })
    expect(trigger).toHaveAttribute("data-state", "open")
    expect(trigger.className).toContain("data-[state=open]:text-brand")
    const icon = trigger.querySelector("[data-quick-actions-icon]")!
    expect(icon.getAttribute("class")).toContain("motion-safe:group-data-[state=open]/hicon:rotate-45")
    for (const square of icon.querySelectorAll("rect")) {
      expect(square.getAttribute("class")).toContain("motion-safe:group-data-[state=open]/hicon:fill-current")
    }
    // Every fill and turn is motion-safe: reduced motion keeps the colour change only.
    const motion = [icon, ...icon.querySelectorAll("rect")]
      .flatMap((node) => node.getAttribute("class")!.split(" "))
      .filter((name) => /(fill-current|rotate-)/.test(name))
    expect(motion.length).toBeGreaterThan(0)
    expect(motion.filter((name) => !name.startsWith("motion-safe:"))).toEqual([])
  })

  // H13: the same right-anchored panel as Settings, with Notifications' header row.
  it("opens the Settings panel's frame with a titled header and a close button", () => {
    render(<ActionsMenu initialOpen />)
    const panel = screen.getByTestId("quick-actions-panel")
    // The Settings panel's classes: its frame (with its own padding), width and scrolling.
    const settingsPanel = source("../site-chrome/settings-menu.tsx").match(/"(z-50 max-h-\[[^"]+)"/)![1]!.split(" ")
    const frame = HEADER_PANEL_CLASS.split(" ").filter((name) => !/^p-\d/.test(name))
    expect(panel.className.split(" ")).toEqual(expect.arrayContaining([...frame, ...settingsPanel]))
    expect(within(panel).getByRole("heading", { level: 2 })).toHaveTextContent("Quick actions")
    expect(panel).toHaveAccessibleName("Quick actions")
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }))
    expect(screen.queryByTestId("quick-actions-panel")).toBeNull()
  })

  it("lists Deposit and Borrow as plain rows, then each product's actions under its label", () => {
    render(<ActionsMenu initialOpen />)
    const panel = screen.getByTestId("quick-actions-panel")
    const rows = within(panel).getAllByRole("link")
    expect(rows.map((row) => row.textContent)).toEqual(ORDER)
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(ALL.map((action) => action.href))
    for (const row of rows) {
      expect(row.className.split(" ")).toEqual(expect.arrayContaining(["min-h-9", "px-3", "py-1", "text-[13px]"]))
      expect(row.querySelector("svg")).not.toBeNull()
    }
    expect(within(panel).getAllByRole("heading", { level: 3 }).map((label) => label.textContent)).toEqual(
      HEADER_ACTION_GROUPS.map((group) => group.label),
    )
    // No tiles and no brand fill: rows only.
    expect(panel.innerHTML).not.toMatch(/(^|[\s"])bg-brand|grid-cols-2/)
  })

  it("closes on Escape and on a pick", () => {
    render(<ActionsMenu initialOpen />)
    fireEvent.keyDown(screen.getByTestId("quick-actions-panel"), { key: "Escape" })
    expect(screen.queryByTestId("quick-actions-panel")).toBeNull()
    cleanup()
    render(<ActionsMenu initialOpen />)
    fireEvent.click(within(screen.getByTestId("quick-actions-panel")).getByRole("link", { name: "Repay" }))
    expect(screen.queryByTestId("quick-actions-panel")).toBeNull()
  })

  it("sits right after the search in the header and loads its menu on intent", () => {
    const header = source("../site-chrome/desktop-header.tsx")
    expect(header).toMatch(/<LazySearchCommand tone="header" \/>\s*<DeferredActionsMenu \/>/)
    expect(source("../site-chrome/deferred-panels.tsx")).toMatch(/import\("\.\/actions-menu"\)/)
  })
})

describe("phone menu", () => {
  it("lists the same actions under an Actions heading", () => {
    const { container } = render(<MobileMenu initialOpen />)
    const section = container.querySelector('[data-testid="mobile-menu-actions"]') as HTMLElement
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent("Actions")
    const links = within(section).getAllByRole("link")
    expect(links.map((link) => link.textContent)).toEqual(ORDER)
    expect(links.map((link) => link.getAttribute("href"))).toEqual(ALL.map((action) => action.href))
  })
})
