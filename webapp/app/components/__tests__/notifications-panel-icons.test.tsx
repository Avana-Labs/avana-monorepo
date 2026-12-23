import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Digest } from "@/app/components/site-chrome/notification-digest"
import { NotificationsPanel } from "@/app/components/site-chrome/notifications-panel"
import { stillDismissed } from "@/app/components/site-chrome/critical-moment-banner"

const setPositionAlert = vi.fn()
let digest: Digest | null

vi.mock("@/app/components/site-chrome/use-notification-digest", () => ({
  useNotificationDigest: () => ({
    wallet: "0x7000000000000000000000000000000000000001",
    sandbox: true,
    digest,
    quota: { used: 3, limit: 20 },
    setPositionAlert,
  }),
}))
vi.mock("@/app/components/site-chrome/push-notifications", () => ({
  usePushNotifications: () => ({ supported: false, state: "idle", enable: vi.fn() }),
}))

const BRIEF: Digest["brief"] = { periodMs: 86_400_000, netValueUsd: null, changeUsd: null, earnedUsd: 4.2, best: { subject: "USDC", apyPct: 5.1, href: "/earn/assets/usdc" }, rateMoves: [] }

afterEach(() => cleanup())

describe("NotificationsPanel", () => {
  it("reads Summary, Today, Needs you and Watching top to bottom; every item links to its page; a position sets its own alert level", () => {
    digest = {
      name: "Josue",
      brief: BRIEF,
      needs: [
        { id: "liquidation-risk:market:wbtc-usdc", kind: "liquidation-risk", urgency: 100, subject: "WBTC/USDC", href: "/borrow/collateral/wbtc-usdc", at: 1, healthFactor: 1.04, alertBelow: 1.5, positionKey: "market:wbtc-usdc" },
        { id: "tx-failed:1", kind: "tx-failed", urgency: 50, subject: "", href: "/activity/0xabc", at: 1 },
      ],
      watch: [{ id: "earn-idle:usdt", kind: "earn-idle", urgency: 25, subject: "USDT", href: "/earn/assets/usdt", at: 1, amountUsd: 900, ratePct: 4 }],
      critical: null,
    }
    render(<NotificationsPanel onClose={() => {}} />)
    // The greeting is the drawer's title (Josue, 22 Dec); the Summary is one sentence from the same numbers.
    expect(screen.getByTestId("notifications-title").textContent).toMatch(/Josue/)
    expect(screen.getByTestId("notifications-brief").textContent).toContain(
      "You earned $4.20 today. WBTC / USDC is at 1.04 health. Liquidation starts at 1.00.",
    )
    expect(screen.getByText("17 of 20 Ask AI questions left today.")).toBeTruthy()
    // Today: one line each; a missing row (rewards) is hidden.
    expect(screen.getByText("Earned, 24h")).toBeTruthy()
    expect(screen.getByText("Best position").parentElement?.textContent).toBe("Best positionUSDC5.10%")
    expect(screen.getByText("Lowest health").parentElement?.textContent).toBe("Lowest healthWBTC / USDC1.04")
    expect(screen.queryByText("Rewards ready")).toBeNull()
    expect(screen.getByText("Watching")).toBeTruthy()
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(within(items[0]!).getByRole("link", { name: "Repay now" }).getAttribute("href")).toBe("/borrow/collateral/wbtc-usdc")
    expect(within(items[1]!).getByRole("link", { name: "View receipt" }).getAttribute("href")).toBe("/activity/0xabc")
    expect(within(items[2]!).getByRole("link", { name: "Supply now" }).getAttribute("href")).toBe("/earn/assets/usdt")
    expect(within(items[0]!).queryAllByRole("radio")).toHaveLength(0)
    const toggle = within(items[0]!).getByRole("button", { name: /WBTC \/ USDC/ })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(within(items[0]!).getByRole("radio", { name: /2\.00/ }))
    expect(setPositionAlert).toHaveBeenCalledWith("market:wbtc-usdc", 2)
    expect(screen.queryAllByTestId("notification-icon-glyph").length).toBeLessThan(3)
  })

  it("Watching shows a healthy position on one line: name, health bar, health", () => {
    digest = {
      name: null,
      brief: { ...BRIEF, earnedUsd: null, best: null },
      needs: [{ id: "rewards-ready", kind: "rewards-ready", urgency: 35, subject: "", href: "/rewards", at: 1 }],
      watch: [{ id: "position:loop:crv", kind: "position", urgency: 50, subject: "CRV/crvUSD", href: "/loop/crv", at: 1, healthFactor: 2.1, alertBelow: 2, positionKey: "loop:crv" }],
      critical: null,
    }
    render(<NotificationsPanel onClose={() => {}} />)
    expect(screen.getByTestId("notifications-brief").textContent).toContain("CRV / crvUSD is closest to your alert at 2.10.")
    expect(screen.getByText("Rewards ready", { selector: "dt" }).parentElement?.textContent).toBe("Rewards readyAVA")
    const items = screen.getAllByRole("listitem")
    expect(within(items[0]!).getByRole("link", { name: "Redeem AVA" }).getAttribute("href")).toBe("/rewards")
    expect(within(items[1]!).getByRole("link", { name: "CRV / crvUSD" }).getAttribute("href")).toBe("/loop/crv")
    expect(within(items[1]!).getByRole("img", { name: "Health 2.10" })).toBeTruthy()
    fireEvent.click(within(items[1]!).getByRole("button", { name: "Alert me below" }))
    expect(within(items[1]!).getAllByRole("radio")).toHaveLength(3)
  })

  // S7-69: a failed read fell into the empty digest's branch and told the wallet that nothing was wrong.
  it("says the read failed, never that nothing needs the visitor", () => {
    digest = null
    render(<NotificationsPanel onClose={() => {}} />)
    expect(screen.getByTestId("notifications-failed").textContent).toBe("Notifications did not load. Try again in a moment.")
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull()
    expect(screen.queryByTestId("notifications-brief")).toBeNull()
  })

  it("stays short when nothing needs the visitor", () => {
    digest = { name: null, brief: { ...BRIEF, earnedUsd: null, best: null }, needs: [], watch: [], critical: null }
    render(<NotificationsPanel onClose={() => {}} />)
    expect(screen.getByText("Nothing needs you right now.")).toBeTruthy()
    expect(screen.queryAllByRole("listitem")).toHaveLength(0)
  })
})

describe("critical banner dismissal", () => {
  const item = { id: "liquidation-risk:a", kind: "liquidation-risk" as const, urgency: 100, subject: "A", href: "/", at: 1, healthFactor: 1.06 }
  it("holds for the same position until health falls further", () => {
    expect(stillDismissed(item, { id: "liquidation-risk:a", hf: 1.07 })).toBe(true)
    expect(stillDismissed({ ...item, healthFactor: 1.04 }, { id: "liquidation-risk:a", hf: 1.07 })).toBe(false)
    expect(stillDismissed(item, { id: "other", hf: 1.07 })).toBe(false)
  })
})
