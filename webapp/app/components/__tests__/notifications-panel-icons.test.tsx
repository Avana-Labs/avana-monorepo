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

const BRIEF: Digest["brief"] = { periodMs: 86_400_000, netValueUsd: null, changeUsd: null, earnedUsd: 4.2, best: { subject: "USDC", apyPct: 5.1, href: "/hub/assets/usdc" }, rateMoves: [] }

afterEach(() => cleanup())

describe("NotificationsPanel", () => {
  it("reads brief, needs and watch top to bottom; every item links to its page; a position sets its own alert level", () => {
    digest = {
      name: "Josue",
      brief: BRIEF,
      needs: [
        { id: "liquidation-risk:market:wbtc-usdc", kind: "liquidation-risk", urgency: 100, subject: "WBTC/USDC", href: "/borrow/collateral/wbtc-usdc", at: 1, healthFactor: 1.04, alertBelow: 1.5, positionKey: "market:wbtc-usdc" },
        { id: "tx-failed:1", kind: "tx-failed", urgency: 50, subject: "", href: "/transactions/0xabc", at: 1 },
      ],
      watch: [{ id: "earn-idle:usdt", kind: "earn-idle", urgency: 25, subject: "USDT", href: "/hub/assets/usdt", at: 1, amountUsd: 900, ratePct: 4 }],
      critical: null,
    }
    render(<NotificationsPanel onClose={() => {}} />)
    // The greeting is the drawer's title now (Josue, 22 Dec), not a line in the brief.
    expect(screen.getByTestId("notifications-title").textContent).toMatch(/Josue/)
    expect(screen.getByText("USDC is your best performer at 5.10% APY.")).toBeTruthy()
    expect(screen.getByText("17 of 20 Ask AI questions left today.")).toBeTruthy()
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(within(items[0]!).getByRole("link", { name: "Repay now" }).getAttribute("href")).toBe("/borrow/collateral/wbtc-usdc")
    expect(within(items[1]!).getByRole("link", { name: "View receipt" }).getAttribute("href")).toBe("/transactions/0xabc")
    expect(within(items[2]!).getByRole("link", { name: "Supply now" }).getAttribute("href")).toBe("/hub/assets/usdt")
    expect(within(items[0]!).queryAllByRole("radio")).toHaveLength(0)
    const toggle = within(items[0]!).getByRole("button", { name: "Alert me below" })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(within(items[0]!).getByRole("radio", { name: /2\.00/ }))
    expect(setPositionAlert).toHaveBeenCalledWith("market:wbtc-usdc", 2)
    expect(screen.queryAllByTestId("notification-icon-glyph").length).toBeLessThan(3)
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
