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

import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import type { WalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import type { BorrowSpokeGroup } from "../borrow-groups"
import { ForYouSection } from "../for-you"

function row(id: string, kind = "tx", read = false) {
  return { id, category: "earn", kind, title: `Title ${id}`, body: `Body ${id}`, href: `/${id}`, createdAt: 0, read }
}

const section = () => <ForYouSection borrowGroups={[]} loopRows={[]} rewards={undefined} />
const titles = () => screen.getAllByRole("article").map((card) => card.querySelector("h3")?.textContent)
const cardOfKind = (kind: string) => screen.getAllByRole("article").find((card) => card.getAttribute("data-kind") === kind)

function walletRewards(availablePoints: number, completedQuests: string[] = []): WalletRewards {
  return {
    earnedPoints: availablePoints,
    completedQuests: new Set(completedQuests),
    historyChecked: true,
    availablePoints,
    redemption: { pointsPerStep: 1_000, bpsPerStep: 10, days: 30, maxBps: 50 },
    activeRedemptions: [],
  }
}

beforeEach(() => {
  state.rows = [row("a"), row("b"), row("c"), row("d"), row("e", "tx", true)]
  state.tokens = []
  state.markRead.mockClear()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

// P26: For you is a compact strip under the chart: three small cards in a row, the rest behind Show more.
describe("For you", () => {
  it("shows the first three unread notifications as small cards in one row, with no arrows", () => {
    render(section())
    expect(titles()).toEqual(["Title a", "Title b", "Title c"])
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Previous" })).toBeNull()
    // Each card: its icon, a short title, one line and a small action.
    const card = screen.getAllByRole("article")[0]!
    expect(card.querySelector("h3")?.className).toContain("text-[13px]")
    expect(card.querySelector("a")?.textContent).toBe("View")
  })

  it("marks a card's notifications read when it is dismissed", () => {
    state.rows = [row("h2", "health"), row("t1"), row("h1", "liquidation-risk")]
    render(section())
    expect(titles().slice(0, 2)).toEqual(["Low health", "Title t1"])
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
    // The strip's cards carry no kind badge at all, so none can differ.
    expect(screen.queryAllByTestId("for-you-badge")).toHaveLength(0)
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

// M16: a card's title fits the narrow strip at 1280 and 1440: a short title, with the count, amount or name under it.
describe("For you titles", () => {
  // The title has its own line across the card, so the action never takes from it, and every card is built from the
  // same fixed-height lines, so the strip keeps one height whatever the text.
  it("gives the title its own line across the card, over the icon, the value and the action", () => {
    state.rows = [row("a")]
    state.tokens = [{ marketId: "usdc", symbol: "USDC", balance: 12_000, valueUsd: 12_000, apyPct: 5.22 }]
    render(section())
    const cards = screen.getAllByRole("article")
    expect(cards.map((card) => card.getAttribute("data-kind"))).toEqual(["notification", "suggestion", "quest"])
    for (const card of cards) {
      const [title, body] = Array.from(card.children)
      expect(title?.tagName).toBe("H3")
      expect(title?.className).toContain("leading-[18px]")
      expect(title?.querySelector("a")).toBeNull()
      // One 36px row under it: the icon, then the value or reason line over the action.
      expect(body?.className).toContain("h-9")
      expect(body?.querySelector("[aria-hidden]")).not.toBeNull()
      expect(body?.querySelector(".leading-5")).not.toBeNull()
      expect(body?.querySelector("a")?.className).toContain("leading-4")
    }
  })

  it("titles the points card Points ready, with the count in the line under it", () => {
    state.rows = [{ ...row("r1", "rewards-ready"), category: "rewards" }]
    const count = (1_284).toLocaleString()
    render(<ForYouSection borrowGroups={[]} loopRows={[]} rewards={walletRewards(1_284)} />)
    const card = cardOfKind("rewards")
    expect(card?.querySelector("h3")?.textContent).toBe("Points ready")
    expect(card?.querySelector("h3")?.textContent).not.toContain(count)
    expect(card?.querySelector(".font-data")?.textContent).toBe(`${count} pts`)
    expect(card?.querySelector("a")?.textContent).toBe("Redeem")

    // Before the wallet's points load, the same title over the notification's own line.
    cleanup()
    render(section())
    const pending = cardOfKind("rewards")
    expect(pending?.querySelector("h3")?.textContent).toBe("Points ready")
    expect(pending?.querySelector("p")?.textContent).toBe("Body r1")
  })

  it("titles a borrow account's and a loop's health card Low health, with the health under it", () => {
    state.rows = [row("h1", "health")]
    const group = {
      spokeId: "spoke-1",
      venue: "Uniswap v3",
      hub: "core",
      dex: "Uniswap v3",
      borrowedUsd: 2_000,
      accounts: [
        {
          accountId: "account-1",
          healthFactor: 1.5,
          borrowedUsd: 2_000,
          supply: { liquidationThresholdUsd: 3_000 },
          debts: [
            { id: "debt-1", debtAssetSymbol: "GHO", liquidationThresholdUsd: 3_000, borrowedUsd: 2_000, pool: { id: "pool-1" } },
          ],
        },
      ],
    } as unknown as BorrowSpokeGroup
    render(<ForYouSection borrowGroups={[group]} loopRows={[]} rewards={undefined} />)
    const borrow = cardOfKind("health")
    expect(borrow?.querySelector("h3")?.textContent).toBe("Low health")
    // Repaying $670 of GHO lifts 1.50 to 2.26: the health before → after is the line under the title.
    expect(borrow?.querySelector(".font-data")?.textContent).toBe("1.50→2.26")
    expect(borrow?.querySelector("a")?.textContent).toBe("Repay")

    cleanup()
    const loop = {
      position: { id: "position-1", healthFactor: 1.4 },
      market: { id: "market-1", pairLabel: "wstETH/WETH", category: "eth" },
    } as unknown as DashboardLoopRow
    render(<ForYouSection borrowGroups={[]} loopRows={[loop]} rewards={undefined} />)
    const looped = cardOfKind("health")
    expect(looped?.querySelector("h3")?.textContent).toBe("Low health")
    expect(looped?.querySelector(".font-data")?.textContent).toBe("1.40")
    expect(looped?.querySelector("a")?.textContent).toBe("Deleverage")
  })

  it("gives a rate change and the long quest titles a short title, and keeps the short ones", () => {
    const body = "USDC supply rate rose from 4.10% to 4.55%."
    state.rows = [{ ...row("rate", "rate-change"), title: "USDC supply rate rose", body }]
    render(section())
    expect(titles()).toEqual(["Rate change", "Connect your wallet", "Risk primer"])
    expect(screen.getAllByRole("article")[0]?.querySelector("p")?.textContent).toBe(body)

    cleanup()
    state.rows = []
    render(
      <ForYouSection
        borrowGroups={[]}
        loopRows={[]}
        rewards={walletRewards(0, ["connect-wallet", "review-risk-basics", "favorite-market"])}
      />,
    )
    expect(titles()).toEqual(["First deposit", "Supply $500", "Pin a market"])
  })
})
