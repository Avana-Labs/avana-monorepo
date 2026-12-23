import type { AnchorHTMLAttributes } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Digest } from "@/app/components/site-chrome/notification-digest"

// Josue, 23 Dec: the phone "⋯" sheet opened on its four setting rows, then grew to the full Sandbox layout mid-slide
// ("it gives you a different version first"). Its first render must already be the full layout: the notifications'
// sections around the rows, with placeholders of the same size while the numbers are on their way.

let digest: Digest | null | undefined
let wallet: string | null = "0x7000000000000000000000000000000000000001"

vi.mock("@/app/components/site-chrome/use-notification-digest", () => ({
  useNotificationDigest: () => ({ wallet, sandbox: true, digest, quota: null, setPositionAlert: vi.fn() }),
}))
vi.mock("@/app/components/site-chrome/push-notifications", () => ({
  usePushNotifications: () => ({ supported: false, state: "idle", enable: vi.fn() }),
}))
vi.mock("@/app/lib/network-mode/use-switch-network-mode", () => ({ useSwitchNetworkMode: () => ({ switchTo: vi.fn(), retry: vi.fn() }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ isSignedIn: false }), useHydrated: () => true }))
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ theme: "system", resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))

import { HeaderMoreSheet } from "@/app/components/site-chrome/header-more-sheet"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import { publishPortfolioBrief } from "@/app/portfolio-2/portfolio-brief"

const DIGEST: Digest = {
  name: null,
  brief: { periodMs: 86_400_000, netValueUsd: null, changeUsd: null, earnedUsd: 4.2, best: null, rateMoves: [] },
  needs: [],
  watch: [
    { id: "position:loop:eth", kind: "position", urgency: 45, subject: "ETH/GHO", href: "/loop/eth", at: 1, healthFactor: 2.43, alertBelow: 2, positionKey: "loop:eth" },
    { id: "position:loop:wbtc", kind: "position", urgency: 50, subject: "WBTC/USDT", href: "/loop/wbtc", at: 1, healthFactor: 2.34, alertBelow: 2, positionKey: "loop:wbtc" },
  ],
  critical: null,
}

/** The open sheet's layout right after the first render, with no wait for anything to load. */
function firstLayout() {
  render(
    <NetworkModeProvider mode="sandbox">
      <HeaderMoreSheet initialOpen />
    </NetworkModeProvider>,
  )
  const sheet = document.querySelector('[data-testid="header-more-sheet"]')!
  return {
    sheet,
    groups: [...sheet.querySelectorAll("[data-network-row], [data-sheet-notifications], [data-sheet-rows], [data-sheet-watch]")].map(
      (node) =>
        node.hasAttribute("data-network-row")
          ? "network"
          : node.hasAttribute("data-sheet-notifications")
            ? "notifications"
            : node.hasAttribute("data-sheet-rows")
              ? "rows"
              : "watch",
    ),
  }
}

afterEach(() => {
  cleanup()
  publishPortfolioBrief(null)
  wallet = "0x7000000000000000000000000000000000000001"
})

describe("phone ⋯ sheet opening in the Sandbox", () => {
  it("renders its full layout in the first render: Summary, the rows, then the health slot, two watch rows and View portfolio", () => {
    digest = DIGEST
    const { sheet, groups } = firstLayout()
    expect(groups).toEqual(["network", "notifications", "rows", "watch"])
    expect(sheet.querySelector('[data-testid="notifications-brief"]')).not.toBeNull()
    expect(sheet.querySelectorAll('[data-testid="notifications-watch"] li')).toHaveLength(2)
    expect(sheet.querySelector('[data-testid="notifications-health"]')).not.toBeNull()
    expect([...sheet.querySelectorAll("a")].some((link) => link.textContent === "View portfolio")).toBe(true)
  })

  it("keeps that layout with same-size placeholders while the numbers are on their way, never the rows alone", () => {
    digest = undefined
    const { sheet, groups } = firstLayout()
    expect(groups).toEqual(["network", "notifications", "rows", "watch"])
    expect(sheet.querySelector('[data-testid="notifications-brief-placeholder"]')).not.toBeNull()
    expect(sheet.querySelectorAll('[data-testid="notifications-watch-placeholder"] li')).toHaveLength(2)
    expect(sheet.querySelector('[data-testid="notifications-health"]')).not.toBeNull()
    expect([...sheet.querySelectorAll("a")].some((link) => link.textContent === "View portfolio")).toBe(true)
  })

  it("lays out the final Needs you and Things to watch rows while only the Portfolio's brief is on its way", () => {
    digest = { ...DIGEST, needs: [{ id: "rewards-ready", kind: "rewards-ready", urgency: 35, subject: "", href: "/rewards", at: 1 }] }
    publishPortfolioBrief("pending")
    const { sheet, groups } = firstLayout()
    expect(groups).toEqual(["network", "notifications", "rows", "watch"])
    // The Summary's bars are the engine's own sentence, laid out but not shown.
    const placeholder = sheet.querySelector('[data-testid="notifications-brief-placeholder"]')!
    expect(placeholder.querySelector('span[aria-hidden="true"]')?.textContent).toContain("in the last 24 hours")
    expect(sheet.querySelector('[data-testid="notifications-needs"]')).not.toBeNull()
    expect(sheet.querySelectorAll('[data-testid="notifications-watch"] li')).toHaveLength(2)
  })

  it("is the network row and the setting rows alone with no wallet (Sepolia signed out)", () => {
    wallet = null
    digest = undefined
    const { groups } = firstLayout()
    expect(groups).toEqual(["network", "rows"])
  })

  it("has the notifications in its own chunk, not lazily loaded inside it", async () => {
    const { readFileSync } = await import("node:fs")
    const { resolve } = await import("node:path")
    const source = readFileSync(resolve(__dirname, "../site-chrome/header-more-sheet.tsx"), "utf8")
    expect(source).toMatch(/import \{ NotificationsSheetSections, useWarmNotificationsSheet \} from "\.\/notifications-panel"/)
    expect(source).not.toMatch(/lazy\(\(\) =>\s*import\("\.\/notifications-panel"\)/)
  })
})
