import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Digest } from "@/app/components/site-chrome/notification-digest"
import { NotificationsPanel } from "@/app/components/site-chrome/notifications-panel"
import { summaryLine } from "@/app/components/site-chrome/notification-digest"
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
  it("reads the title, Summary, Needs you and Things to watch top to bottom; every item links to its page; a position sets its own alert level", () => {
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
    // The title only (Josue, 22 Dec): no greeting, no gear or close icon.
    expect(screen.getByTestId("notifications-title").textContent).toBe("Notifications")
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Notification settings" })).toBeNull()
    expect(screen.getByTestId("notifications-brief").textContent).toContain(
      "You earned $4.20 in the last 24 hours. WBTC / USDC is at 1.04 health. Liquidation starts at 1.00. Repay some debt to bring it back above 1.50.",
    )
    expect(screen.getByText("17 of 20 Ask AI questions left today.")).toBeTruthy()
    // No Today card, no greeting, no preview button.
    expect(screen.queryByText("Today")).toBeNull()
    expect(screen.queryByText("Earned, 24h")).toBeNull()
    expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Preview alert" })).toBeNull()
    expect(screen.getByText("Things to watch")).toBeTruthy()
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(within(items[0]!).getByRole("link", { name: "Repay now" }).getAttribute("href")).toBe("/borrow/collateral/wbtc-usdc")
    expect(within(items[1]!).getByRole("link", { name: "View receipt" }).getAttribute("href")).toBe("/activity/0xabc")
    expect(within(items[2]!).getByRole("link", { name: "Deposit now" }).getAttribute("href")).toBe("/earn/assets/usdt")
    expect(within(items[0]!).queryAllByRole("radio")).toHaveLength(0)
    const toggle = within(items[0]!).getByRole("button", { name: /WBTC \/ USDC/ })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(within(items[0]!).getByRole("radio", { name: /2\.00/ }))
    expect(setPositionAlert).toHaveBeenCalledWith("market:wbtc-usdc", 2)
  })

  it("Things to watch lists every position not under its alert, lowest health first, with its bar, then the loop offer", () => {
    digest = {
      name: null,
      brief: { ...BRIEF, earnedUsd: null, best: null },
      needs: [{ id: "rewards-ready", kind: "rewards-ready", urgency: 35, subject: "", href: "/rewards", at: 1 }],
      watch: [
        { id: "loop-fit:usdc-gho", kind: "loop-fit", urgency: 40, subject: "USDC/GHO", href: "/loop/usdc-gho", at: 1, ratePct: 11.05 },
        { id: "position:loop:eth", kind: "position", urgency: 45, subject: "ETH/GHO", href: "/loop/eth", at: 1, healthFactor: 2.43, alertBelow: 2, positionKey: "loop:eth" },
        { id: "position:loop:wbtc", kind: "position", urgency: 50, subject: "WBTC/USDT", href: "/loop/wbtc", at: 1, healthFactor: 2.34, alertBelow: 2, positionKey: "loop:wbtc" },
        { id: "position:loop:usdc", kind: "position", urgency: 20, subject: "USDC/USDT", href: "/loop/usdc", at: 1, healthFactor: 2.76, alertBelow: 2, positionKey: "loop:usdc" },
      ],
      critical: null,
    }
    render(<NotificationsPanel onClose={() => {}} />)
    expect(within(screen.getByTestId("notifications-needs")).getByRole("link", { name: "Redeem AVA" }).getAttribute("href")).toBe("/rewards")
    const rows = within(screen.getByTestId("notifications-watch")).getAllByRole("listitem")
    expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual(["WBTC / USDT", "ETH / GHO", "USDC / USDT", "Loop USDC/GHO up to 11.05%"])
    expect(within(rows[0]!).getByText("Health 2.34")).toBeTruthy()
    expect(within(rows[0]!).getByRole("link", { name: "View position" }).getAttribute("href")).toBe("/loop/wbtc")
    expect(within(rows[0]!).getByRole("img", { name: "Health 2.34" })).toBeTruthy()
    expect(within(rows[0]!).getByText("Liquidation 1.00")).toBeTruthy()
    expect(within(rows[0]!).getByText("Your alert 2.00")).toBeTruthy()
    expect(within(rows[3]!).getByText("You already hold the collateral for this loop.")).toBeTruthy()
    expect(within(rows[3]!).getByRole("link", { name: "View loop" }).getAttribute("href")).toBe("/loop/usdc-gho")
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Alert me below" }))
    expect(within(rows[0]!).getAllByRole("radio")).toHaveLength(4)
  })

  it("opens blank, never on Loading…, in the moment before the digest arrives", () => {
    digest = undefined as unknown as Digest | null
    render(<NotificationsPanel onClose={() => {}} />)
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(screen.getByTestId("notifications-title").textContent).toBe("Notifications")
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

describe("summaryLine", () => {
  const t = (key: string) => key
  const f = { money: (usd: number) => `$${usd.toFixed(2)}`, when: () => "soon" }
  it("names the lowest of several positions under their alert and the action, never a dollar repay figure", () => {
    const d: Digest = {
      name: null,
      brief: { ...BRIEF, earnedUsd: 34.29 },
      needs: [
        { id: "health-low:loop:uni", kind: "health-low", urgency: 70, subject: "UNI/USDC", href: "/loop/uni", at: 1, healthFactor: 1.95, alertBelow: 2, positionKey: "loop:uni" },
        { id: "health-low:loop:crv", kind: "health-low", urgency: 72, subject: "CRV/crvUSD", href: "/loop/crv", at: 1, healthFactor: 1.8, alertBelow: 2, positionKey: "loop:crv" },
      ],
      watch: [],
      critical: null,
    }
    expect(summaryLine(d, t, f, "Good evening")).toBe(
      "Good evening. You earned $34.29 in the last 24 hours. 2 positions are under your alert. CRV / crvUSD is lowest at 1.80. Deleverage to bring it back above 2.00.",
    )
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
