import { describe, expect, it } from "vitest"
import type { NotificationRow } from "@/app/components/site-chrome/notification-feed"
import {
  buildForYouCards,
  forYouPage,
  MAX_FOR_YOU_CARDS,
  swapFigure,
  type ForYouFiller,
  type ForYouLive,
} from "../for-you-model"

function row(id: string, kind: string, category: NotificationRow["category"], read = false): NotificationRow {
  return { id, kind, category, title: `title ${id}`, body: `body ${id}`, href: `/${id}`, createdAt: 0, read }
}

const text = (notification: NotificationRow) => ({
  title: notification.title,
  reason: notification.body,
  action: { label: "View", href: notification.href ?? "/" },
})
const NO_LIVE = { health: null, rewards: null }

// Josue (2 Dec 2026): For you is made of the notification feed's highlights, and dismissing a card reads them.
describe("For you cards", () => {
  it("highlights the unread notifications under their own ids", () => {
    const cards = buildForYouCards([row("a", "tx", "earn"), row("b", "tx", "borrow", true), row("c", "cooldown", "earn")], NO_LIVE, text)
    expect(cards.map((card) => [card.id, card.kind, card.notificationIds, card.title, card.reason])).toEqual([
      ["a", "notification", ["a"], "title a", "body a"],
      ["c", "notification", ["c"], "title c", "body c"],
    ])
  })

  it("puts the health alerts first as one card, then the rewards card", () => {
    const rows = [
      row("t1", "tx", "earn"),
      row("h2", "health", "positions"),
      row("r1", "rewards-ready", "rewards"),
      row("h1", "liquidation-risk", "positions"),
    ]
    const cards = buildForYouCards(rows, NO_LIVE, text)
    expect(cards.map((card) => [card.kind, card.id, card.notificationIds])).toEqual([
      ["health", "h2", ["h2", "h1"]],
      ["rewards", "r1", ["r1"]],
      ["notification", "t1", ["t1"]],
    ])
    expect(cards[0]).toMatchObject({ title: "title h2", reason: "body h2", figure: "", notificationKind: "health" })
  })

  it("says what to do now when the wallet's live state allows, and only for an unread notification", () => {
    const health: ForYouLive = {
      iconSymbol: "GHO",
      title: "Repay $2.1K of GHO",
      reason: "Uniswap v3 health is 1.42 (Watch)",
      figure: "1.42",
      figureAfter: "2.27",
      figureTone: "warning",
      action: { label: "Repay", href: "/actions/borrow/repay" },
    }
    expect(buildForYouCards([row("h", "health", "positions")], { health, rewards: null }, text)).toEqual([
      expect.objectContaining({ id: "h", kind: "health", notificationIds: ["h"], ...health }),
    ])
    expect(buildForYouCards([row("h", "health", "positions", true)], { health, rewards: null }, text)).toEqual([])
  })

  // P20: the row always holds three cards; suggestions, then quests, fill it when notifications run short.
  it("fills the row with the fillers when there are fewer than three notifications", () => {
    const filler = (id: string, kind: "suggestion" | "quest"): ForYouFiller => ({
      id,
      kind,
      title: id,
      reason: "",
      figure: "",
      action: { label: "Deposit", href: "/" },
    })
    const fillers = [filler("usdc", "suggestion"), filler("q1", "quest"), filler("q2", "quest")]
    const cards = buildForYouCards([row("a", "tx", "earn")], NO_LIVE, text, fillers)
    expect(cards.map((card) => [card.id, card.kind, card.notificationIds])).toEqual([
      ["a", "notification", ["a"]],
      ["usdc", "suggestion", []],
      ["q1", "quest", []],
    ])
    expect(cards[0].iconRow).toEqual({ kind: "tx", category: "earn", body: "body a" })
    expect(buildForYouCards([row("a", "tx", "earn"), row("b", "tx", "earn"), row("c", "tx", "earn")], NO_LIVE, text, fillers)).toHaveLength(3)
  })

  it("keeps three pages of three", () => {
    const rows = Array.from({ length: 12 }, (_, index) => row(`n${index}`, "tx", "earn"))
    expect(buildForYouCards(rows, NO_LIVE, text)).toHaveLength(MAX_FOR_YOU_CARDS)
  })
})

describe("For you pages", () => {
  const cards = ["a", "b", "c", "d", "e", "f", "g"]

  it("shows whole pages, clamped to the cards there are", () => {
    expect(forYouPage(cards, 0, 3)).toEqual({ cards: ["a", "b", "c"], page: 0, pageCount: 3 })
    expect(forYouPage(cards, 2, 3)).toEqual({ cards: ["g"], page: 2, pageCount: 3 })
    expect(forYouPage(cards, 5, 3)).toEqual({ cards: ["g"], page: 2, pageCount: 3 })
    expect(forYouPage(cards, -1, 2)).toEqual({ cards: ["a", "b"], page: 0, pageCount: 4 })
    expect(forYouPage([], 0, 3)).toEqual({ cards: [], page: 0, pageCount: 1 })
  })
})

// P20: a filled swap's card shows the swap's value.
describe("swapFigure", () => {
  const usd = (value: number) => `$${value.toFixed(2)}`
  const prices: Record<string, number> = { USDT: 1, USDC: 1 }
  const priceFor = (symbol: string) => prices[symbol]

  it("values the amount received at its token's price, else the amount paid at its own", () => {
    expect(swapFigure("2,500 USDC → 2,497.10 USDT", priceFor, usd)).toBe("$2497.10")
    expect(swapFigure("2,500 USDC → 0.81 WETH", priceFor, usd)).toBe("$2500.00")
  })

  it("shows the amount received as written without a price, dots when amounts are hidden, nothing for other rows", () => {
    expect(swapFigure("0.5 ETH → 1.2 WSTETH", priceFor, usd)).toBe("1.2 WSTETH")
    expect(swapFigure("2,500 USDC → 2,497.10 USDT", priceFor, usd, true)).toBe("••••")
    expect(swapFigure("Lend · USDC", priceFor, usd)).toBeNull()
  })
})
