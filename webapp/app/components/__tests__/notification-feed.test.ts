import { describe, expect, it } from "vitest"
import { FEED_PHRASES } from "@sandbox/app/lib/sandbox-engine/wallet/notifications"
import {
  addReadIds,
  displayNotificationBody,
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

describe("notification bodies under Settings", () => {
  const euro = (usd: number) => `€${(usd * 0.9).toFixed(2)}`
  it("shows dollar figures in the chosen currency", () => {
    expect(displayNotificationBody("WBTC · $54,543.62", { exact: euro, hide: false })).toBe("WBTC · €49089.26")
    expect(displayNotificationBody("1 ETH → 1,485.01 USDC", { exact: euro, hide: false })).toBe("1 ETH → 1,485.01 USDC")
  })

  it("hides balances and token amounts, never health factors, rates or words", () => {
    const hidden = (body: string) => displayNotificationBody(body, { exact: euro, hide: true })
    expect(hidden("WBTC · $54,543.62")).toBe("WBTC · ••••")
    expect(hidden("1 ETH → 1,485.01 USDC")).toBe("•••• ETH → •••• USDC")
    expect(hidden("0.5 wstETH → 0.6 ETH")).toBe("•••• wstETH → •••• ETH")
    expect(hidden("WETH/USDC · 1.31")).toBe("WETH/USDC · 1.31")
    expect(hidden("AAVE / GHO · 1.5× → 2.5×")).toBe("AAVE / GHO · 1.5× → 2.5×")
    expect(hidden("A borrow position's health factor is 1.02. At 1.00 it can be liquidated.")).toBe(
      "A borrow position's health factor is 1.02. At 1.00 it can be liquidated.",
    )
    expect(hidden("USDC supply rate rose from 3.20% to 4.10%.")).toBe("USDC supply rate rose from 3.20% to 4.10%.")
  })
})

describe("notification text", () => {
  it("has a translation key for every phrase the Sandbox feed writes", () => {
    for (const phrase of FEED_PHRASES) expect(translateNotificationText(phrase, marked)).toBe(marked(phrase))
  })

  it("shows other text as written", () => {
    expect(translateNotificationText("USDC · $500.00", marked)).toBe("USDC · $500.00")
    expect(translateNotificationText("Unknown thing is confirmed on chain.", marked)).toBe("Unknown thing is confirmed on chain.")
  })

  // Fable 23 Dec, row 3: the backend's bodies stayed English and said "Supply" and "Lend".
  it("translates the backend's sentences, the action inside an outcome too", () => {
    expect(translateNotificationText("Your deposit to Earn is confirmed on chain.", marked)).toBe(
      "«Your deposit to Earn is confirmed on chain.»",
    )
    expect(translateNotificationText("Position liquidated", marked)).toBe("«Position liquidated»")
    expect(translateNotificationText("Deposit: confirmed on chain.", marked)).toBe("«{action}: confirmed on chain.»".replace("{action}", "«Deposit»"))
    expect(translateNotificationText("Repay with collateral: not included on chain and dropped. You can submit it again.", marked)).toBe(
      "«{action}: not included on chain and dropped. You can submit it again.»".replace("{action}", "«Repay with collateral»"),
    )
  })

  it("translates sentences with figures around the figures", () => {
    expect(translateNotificationText("USDC supply rate rose from 3.20% to 4.10%.", (key) => key)).toBe("USDC deposit rate is up to 4.10% (was 3.20%).")
    expect(translateNotificationText("USDC supply rate rose", marked)).toBe("«USDC deposit rate rose»")
    expect(translateNotificationText("A borrow position's health factor is 1.02. At 1.00 it can be liquidated. Repay or add collateral now.", marked)).toBe(
      "«A borrow position's health factor is 1.02. At 1.00 it can be liquidated. Repay or add collateral now.»",
    )
  })

  it("reads a row stored before 23 Dec as today's sentence", () => {
    const english = (key: string) => key
    expect(translateNotificationText("Supply confirmed", english)).toBe("Deposit confirmed")
    expect(translateNotificationText("Your supply to Lend is confirmed on chain.", english)).toBe("Your deposit to Earn is confirmed on chain.")
    expect(translateNotificationText("Your withdrawal from Lend is confirmed on chain.", english)).toBe(
      "Your withdrawal from Earn is confirmed on chain.",
    )
    expect(translateNotificationText("Supply is confirmed on chain.", english)).toBe("Deposit: confirmed on chain.")
    expect(translateNotificationText("Collateral withdrawal reverted on chain. No funds moved except the gas fee.", english)).toBe(
      "Remove: reverted on chain. No funds moved except the gas fee.",
    )
    expect(translateNotificationText("Repayment was not included on chain and was dropped. You can submit it again.", english)).toBe(
      "Repay: not included on chain and dropped. You can submit it again.",
    )
    expect(translateNotificationText("Supply is confirmed on chain.", marked)).toBe("«{action}: confirmed on chain.»".replace("{action}", "«Deposit»"))
  })
})

describe("reads made in this tab", () => {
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
