import { describe, expect, it } from "vitest"
import { FEED_PHRASES } from "@sandbox/app/lib/sandbox-engine/wallet/notifications"
import {
  addReadIds,
  MAX_LOCAL_READS,
  notificationIcon,
  relativeTime,
  translateNotificationText,
  withLocalReads,
  type NotificationRow,
} from "../site-chrome/notification-feed"

const marked = (key: string) => `«${key}»`

function row(id: string, read = false): NotificationRow {
  return { id, category: "earn", kind: "tx", title: id, body: "", createdAt: 0, read }
}

describe("notification text", () => {
  it("has a translation key for every phrase the Sandbox feed writes", () => {
    for (const phrase of FEED_PHRASES) expect(translateNotificationText(phrase, marked)).toBe(marked(phrase))
  })

  it("shows other text as written", () => {
    expect(translateNotificationText("USDC · $500.00", marked)).toBe("USDC · $500.00")
    expect(translateNotificationText("Your supply to Lend is confirmed on chain.", marked)).toBe(
      "Your supply to Lend is confirmed on chain.",
    )
  })
})

describe("reads kept in this browser", () => {
  it("marks the listed rows read and leaves the rest", () => {
    const rows = [row("a"), row("b"), row("c", true)]
    expect(withLocalReads(rows, new Set(["b", "c"])).map((entry) => entry.read)).toEqual([false, true, true])
    expect(withLocalReads(rows, new Set())).toBe(rows)
  })

  it("keeps the newest reads, without duplicates", () => {
    const many = Array.from({ length: MAX_LOCAL_READS }, (_, index) => `id${index}`)
    const next = addReadIds(new Set(many), ["id0", "new"])
    expect(next.size).toBe(MAX_LOCAL_READS)
    expect(next.has("new")).toBe(true)
    expect(next.has("id0")).toBe(false)
  })
})

describe("notification rows", () => {
  it("draws failures and liquidation risk in red, other rows by category", () => {
    expect(notificationIcon({ kind: "tx-failed", category: "loop" }).tone).toBe("text-destructive")
    expect(notificationIcon({ kind: "liquidation-risk", category: "positions" }).tone).toBe("text-destructive")
    expect(notificationIcon({ kind: "rewards-ready", category: "rewards" }).tone).toBe("text-brand")
  })

  it("names an age in short units", () => {
    const now = Date.UTC(2026, 11, 2, 12)
    expect(relativeTime(now - 30_000, now)).toBe("now")
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5m")
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3h")
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe("2d")
    expect(relativeTime(now - 15 * 86_400_000, now)).toBe("2w")
  })
})
