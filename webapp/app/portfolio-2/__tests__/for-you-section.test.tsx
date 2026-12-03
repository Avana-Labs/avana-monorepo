import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  rows: [] as unknown[] | undefined,
  markRead: vi.fn(),
  tokens: [] as unknown[],
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/display-preferences", () => ({ useAmountDisplayPreferences: () => ({ showDollarAmounts: true }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({ useCurrency: () => ({ compact: (usd: number) => `$${usd}` }) }))
vi.mock("@/app/components/site-chrome/use-notification-feed", () => ({
  useNotificationFeed: () => ({
    wallet: "0x0000000000000000000000000000000000000a11",
    rows: state.rows,
    markRead: state.markRead,
    markAllRead: vi.fn(),
    clearAll: vi.fn(),
  }),
}))
vi.mock("../use-depositable-tokens", () => ({ useDepositableTokens: () => ({ tokens: state.tokens }) }))
vi.mock("@/app/lib/prices/token-prices-context", () => ({
  useCanonicalPriceFor: () => (symbol: string) => ({ USDT: 1, USDC: 1 })[symbol],
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: "0x0000000000000000000000000000000000000a11" }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { ForYouSection } from "../for-you"

function row(id: string, kind = "tx", read = false) {
  return { id, category: "earn", kind, title: `Title ${id}`, body: `Body ${id}`, href: `/${id}`, createdAt: 0, read }
}

const section = () => <ForYouSection borrowGroups={[]} loopRows={[]} rewards={undefined} />
const titles = () => screen.getAllByRole("article").map((card) => card.querySelector("h3")?.textContent)

beforeEach(() => {
  state.rows = [row("a"), row("b"), row("c"), row("d"), row("e", "tx", true)]
  state.tokens = []
  state.markRead.mockClear()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

// Josue (2 Dec 2026): For you shows three whole cards with the arrow on the right edge, made of the notifications.
describe("For you", () => {
  it("shows three whole unread notifications and pages on with the edge arrow", () => {
    render(section())
    expect(titles()).toEqual(["Title a", "Title b", "Title c"])
    expect(screen.queryByRole("button", { name: "Previous" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(titles()).toEqual(["Title d"])
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Previous" }))
    expect(titles()).toEqual(["Title a", "Title b", "Title c"])
  })

  it("keeps its arrows on the cards' edges, not beside the title", () => {
    render(section())
    const heading = screen.getByRole("heading", { name: "For you" })
    expect(heading.parentElement?.querySelectorAll("button")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Next" }).className).toMatch(/absolute/)
  })

  it("marks a card's notifications read when it is dismissed", () => {
    state.rows = [row("h2", "health"), row("t1"), row("h1", "liquidation-risk")]
    render(section())
    expect(titles().slice(0, 2)).toEqual(["Title h2", "Title t1"])
    // Only a notification card can be dismissed; the filler completing the row cannot.
    expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(2)
    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0])
    expect(state.markRead).toHaveBeenCalledWith(["h2", "h1"])
  })

  // P20: a filled swap's card has the big figure the others have, its value; every kind wears one badge.
  it("gives a filled swap's card its value as the figure, and every card one badge style", () => {
    state.rows = [
      { ...row("s1"), title: "Swap filled", body: "2,500 USDC → 2,497.10 USDT" },
      row("h1", "health"),
    ]
    state.tokens = [{ marketId: "usdc", symbol: "USDC", balance: 12_000, valueUsd: 12_000, apyPct: 5.22 }]
    render(section())
    const swap = screen.getAllByRole("article").find((card) => card.querySelector("h3")?.textContent === "Swap filled")!
    expect(swap.querySelector(".font-data")?.textContent).toBe("$2497.1")
    const badges = screen.getAllByTestId("for-you-badge")
    expect(badges.length).toBeGreaterThan(1)
    expect(new Set(badges.map((badge) => badge.className)).size).toBe(1)
  })

  // P11: acting on a card reads its notifications too, so it leaves For you and the bell's count.
  it("marks a card's notifications read when its action is taken, and a filler's action reads nothing", () => {
    state.rows = [row("a")]
    state.tokens = [{ marketId: "usdc", symbol: "USDC", balance: 12_000, valueUsd: 12_000, apyPct: 5.22 }]
    render(section())
    const [notification, suggestion] = screen.getAllByRole("article")
    fireEvent.click(suggestion!.querySelector("a")!)
    expect(state.markRead).not.toHaveBeenCalled()
    fireEvent.click(notification!.querySelector("a")!)
    expect(state.markRead).toHaveBeenCalledWith(["a"])
  })

  // P20: always three cards, each with its icon tile, one value or line and an action button, never a bare date.
  it("fills the row with a suggestion, then quests, each ending on its action", () => {
    state.rows = [row("a")]
    state.tokens = [{ marketId: "usdc", symbol: "USDC", balance: 12_000, valueUsd: 12_000, apyPct: 5.22 }]
    render(section())
    const cards = screen.getAllByRole("article")
    expect(cards.map((card) => card.getAttribute("data-kind"))).toEqual(["notification", "suggestion", "quest"])
    expect(cards[1].querySelector("h3")?.textContent).toBe("{symbol} Lend".replace("{symbol}", "USDC"))
    expect(cards[1]).toHaveTextContent("5.22%")
    expect(cards.map((card) => card.querySelector("a")?.textContent)).toEqual(["View", "Deposit", expect.any(String)])
    expect(cards[0].querySelector("[data-testid='notification-icon']")).not.toBeNull()
    expect(cards[0]).not.toHaveTextContent("1970")
  })

  it("opens the notifications panel from Show more, and leaves an open panel open", () => {
    const opened = vi.fn()
    const trigger = document.createElement("button")
    trigger.setAttribute("data-header-trigger", "notifications")
    trigger.setAttribute("aria-expanded", "false")
    trigger.addEventListener("click", opened)
    document.body.appendChild(trigger)

    render(section())
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(opened).toHaveBeenCalledTimes(1)

    trigger.setAttribute("aria-expanded", "true")
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it("still shows three cards when every notification is read", () => {
    state.rows = [row("a", "tx", true)]
    render(section())
    expect(screen.getAllByRole("article")).toHaveLength(3)
  })
})
