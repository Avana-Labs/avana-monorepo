import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { NotificationRow } from "@/app/components/site-chrome/notification-feed"
import { NotificationsPanel } from "@/app/components/site-chrome/notifications-panel"

const ROWS: NotificationRow[] = [
  { id: "1", category: "loop", kind: "tx", title: "Loop opened", body: "AAVE / GHO · 1.5×", createdAt: 3, read: false },
  { id: "2", category: "earn", kind: "tx", title: "Supply confirmed", body: "USDT · $1,000.00", createdAt: 2, read: true },
  { id: "3", category: "earn", kind: "tx", title: "Swap filled", body: "2,500 USDC → 2,497.10 USDT", createdAt: 1, read: true },
  { id: "4", category: "rewards", kind: "tx", title: "Rewards claimed", body: "120 AVA", createdAt: 0, read: true },
  { id: "5", category: "positions", kind: "health", title: "Health factor is low", body: "AAVE / GHO · 1.32", createdAt: 0, read: true },
]

vi.mock("@/app/components/site-chrome/use-notification-feed", () => ({
  useNotificationFeed: () => ({
    wallet: "0x7000000000000000000000000000000000000001",
    rows: ROWS,
    markRead: vi.fn(),
    markAllRead: vi.fn(),
    clearAll: vi.fn(),
  }),
}))
vi.mock("@/app/components/site-chrome/push-notifications", () => ({
  usePushNotifications: () => ({ supported: false, state: "idle", enable: vi.fn() }),
}))

afterEach(() => cleanup())

describe("NotificationsPanel icons", () => {
  it("draws each notification's real token or pair icon, never the placeholder glyph", () => {
    render(<NotificationsPanel onClose={() => {}} />)
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(ROWS.length)
    const alts = (item: HTMLElement) => within(item).getAllByRole("img", { hidden: true }).map((image) => image.getAttribute("alt"))

    expect(alts(items[0]!)).toEqual(["AAVE", "GHO"])
    expect(alts(items[1]!)).toEqual(["USDT"])
    expect(alts(items[2]!)).toEqual(["USDC", "USDT"])
    expect(alts(items[3]!)).toEqual(["AVA"])
    expect(screen.queryAllByTestId("notification-icon-glyph")).toHaveLength(0)
  })

  it("keeps the amber badge on a health alert's icon only", () => {
    render(<NotificationsPanel onClose={() => {}} />)
    const badges = screen.getAllByTestId("notification-icon-badge")
    expect(badges).toHaveLength(1)
    expect(badges[0]!.closest("[data-testid='notification-icon']")).toHaveAttribute("data-badge", "warning")
    expect(badges[0]!.querySelector("svg")?.getAttribute("class")).toMatch(/text-amber-500/)
  })
})
