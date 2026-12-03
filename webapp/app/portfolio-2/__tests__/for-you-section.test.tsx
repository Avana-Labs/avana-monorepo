import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x0000000000000000000000000000000000000a11"

type Market = {
  id: string
  product: "lend" | "borrow" | "loop" | "umbrella"
  name: string
  apyPct: number
  tvlUsd: number
  iconSymbols: string[]
  preview?: boolean
}

const state = vi.hoisted(() => ({
  markets: [] as unknown[],
  loading: false,
  tokens: [] as unknown[],
  holdings: [] as unknown[],
  borrow: null as unknown,
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/display-preferences", () => ({ useAmountDisplayPreferences: () => ({ showDollarAmounts: true }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => ({ walletId: WALLET }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useBorrowSessionContextOptional: () => state.borrow }))
vi.mock("@/app/components/hot-markets/use-hot-markets", () => ({
  useHotMarkets: () => ({ markets: state.markets, loading: state.loading }),
}))
vi.mock("../use-depositable-tokens", () => ({
  useDepositableTokens: () => ({ tokens: state.tokens, holdings: state.holdings }),
}))
vi.mock("@/app/components/token-icon", () => ({
  TokenIcon: ({ symbol }: { symbol: string }) => <span data-token-icon={symbol} />,
}))
vi.mock("@/app/lib/token-icons", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/token-icons")>()),
  getTokenIconMeta: (symbol: string) => ({ symbol, iconUrl: symbol === "NOICON" ? undefined : `/icons/${symbol}.png` }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { ForYouSection } from "../for-you"

const market = (partial: Partial<Market> & Pick<Market, "id" | "product" | "name" | "apyPct">): Market => ({
  tvlUsd: 1_000_000,
  iconSymbols: partial.name.split("/"),
  ...partial,
})

const LEND = [
  market({ id: "usdc", product: "lend", name: "USDC", apyPct: 4.85 }),
  market({ id: "gho", product: "lend", name: "GHO", apyPct: 9.5 }),
]
const LOOPS = [
  market({ id: "loop-weth-usdt", product: "loop", name: "WETH/USDT", apyPct: 70.8 }),
  market({ id: "loop-usdc-usdt", product: "loop", name: "USDC/USDT", apyPct: 12.4 }),
]

function borrowSession(lp: Record<string, bigint> = {}) {
  const pools = [
    { id: "pool-weth-usdc", tvlUsd: 2_000_000, visuals: [{ symbol: "WETH" }, { symbol: "USDC" }] },
    { id: "pool-usdc-usdt", tvlUsd: 3_000_000, visuals: [{ symbol: "USDC" }, { symbol: "USDT" }] },
  ]
  const rates: Record<string, number> = { "pool-weth-usdc": 3.9, "pool-usdc-usdt": 4.4 }
  return {
    state: { accounts: { [WALLET]: { walletLpBalancesUsd6: lp, collateralPositions: [] } } },
    marketSummaries: pools,
    getBorrowableAssetsForMarket: (id: string) => [{ id: "gho", symbol: "GHO", borrowApr: rates[id] ?? 9 }],
  }
}

const cards = () => screen.getAllByRole("article")
const cardOf = (product: string) => cards().find((card) => card.getAttribute("data-product") === product)
const headline = (product: string) => cardOf(product)?.querySelector("h3")?.textContent

beforeEach(() => {
  state.markets = [...LEND, ...LOOPS]
  state.loading = false
  state.tokens = []
  state.holdings = []
  state.borrow = borrowSession()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

// P33: wireframe 4's For you: one card per product, each this wallet's best market there.
describe("For you", () => {
  it("shows three cards, Lend, Borrow and Loop, each with its icon, headline, figure and one button", () => {
    render(<ForYouSection />)
    expect(cards().map((card) => card.getAttribute("data-product"))).toEqual(["lend", "borrow", "loop"])
    expect(headline("lend")).toBe("Earn {apy} on {symbol}".replace("{apy}", "9.50%").replace("{symbol}", "GHO"))
    expect(headline("borrow")).toBe("Borrow {symbol} at {rate}".replace("{symbol}", "GHO").replace("{rate}", "3.90%"))
    expect(headline("loop")).toBe("Loop {pair} · {apy} APY".replace("{pair}", "WETH/USDT").replace("{apy}", "70.80%"))
    // The token or the pair itself, no tile.
    expect(Array.from(cardOf("loop")!.querySelectorAll("[data-token-icon]"), (icon) => icon.getAttribute("data-token-icon"))).toEqual([
      "WETH",
      "USDT",
    ])
    for (const card of cards()) {
      expect(card.querySelectorAll("a")).toHaveLength(1)
      expect(card.querySelector(".bg-amber-500\\/10, .bg-muted")).toBeNull()
    }
  })

  it("opens each action page on the card's market", () => {
    render(<ForYouSection />)
    const href = (product: string) => cardOf(product)?.querySelector("a")?.getAttribute("href")
    expect(href("lend")).toBe("/actions/lend/deposit?market=gho&return=%2Fportfolio")
    expect(href("borrow")).toBe("/actions/borrow/borrow?market=pool-weth-usdc&asset=gho&return=%2Fportfolio")
    expect(href("loop")).toBe("/actions/loop/loop?market=loop-weth-usdt&return=%2Fportfolio")
    expect(cards().map((card) => card.querySelector("a")?.textContent)).toEqual(["Deposit", "Borrow", "Loop"])
  })

  it("picks the wallet's own markets: the token it holds, and the pool and Loop of the LP it holds", () => {
    state.tokens = [{ marketId: "usdc", symbol: "USDC", balance: 12_000, valueUsd: 12_000, apyPct: 4.85 }]
    state.holdings = [{ symbol: "USDC", balance: 12_000, valueUsd: 12_000 }]
    state.borrow = borrowSession({ "pool-usdc-usdt": 1_000_000n })
    render(<ForYouSection />)
    expect(headline("lend")).toContain("USDC")
    expect(cardOf("lend")).toHaveTextContent("You hold {amount} {symbol}".replace("{amount}", "12,000").replace("{symbol}", "USDC"))
    expect(headline("borrow")).toContain("4.40%")
    expect(cardOf("borrow")).toHaveTextContent("With your {pair} LP".replace("{pair}", "USDC/USDT"))
    expect(headline("loop")).toContain("USDC/USDT")
  })

  it("says why a fallback is offered, and never offers a market without its icon", () => {
    state.markets = [...LEND, market({ id: "loop-x", product: "loop", name: "WETH/NOICON", apyPct: 99 }), ...LOOPS]
    render(<ForYouSection />)
    expect(cardOf("lend")).toHaveTextContent("Highest APY")
    expect(cardOf("borrow")).toHaveTextContent("Lowest borrow rate")
    expect(headline("loop")).toContain("WETH/USDT")
  })

  it("shows the key figure large in brand cyan over its label, with Hot markets' Preview label", () => {
    state.markets = [...LEND, { ...LOOPS[0], preview: true }]
    render(<ForYouSection />)
    const figure = cardOf("loop")!.querySelector(".font-data")!
    expect(figure.textContent).toBe("70.80%")
    expect(figure.className).toContain("text-brand")
    expect(figure.className).toContain("text-[20px]")
    expect(cardOf("loop")).toHaveTextContent("Net APY · Preview")
    expect(cardOf("lend")!.querySelector("[data-preview-label]")).toBeNull()
  })

  it("lets a headline take two lines and keeps the button on one, brand-filled with white text", () => {
    render(<ForYouSection />)
    for (const card of cards()) {
      expect(card.querySelector("h3")?.className).toContain("line-clamp-2")
      const button = card.querySelector("a")!
      expect(button.className).toContain("whitespace-nowrap")
      expect(button.className).toContain("bg-brand")
      expect(button.className).toContain("text-brand-foreground")
      // The type scale's row button, so its size follows the rest of the page's buttons.
      expect(button.className).toContain("min-w-[88px]")
    }
  })

  it("holds three placeholders while the markets load, and shows nothing when there are none", () => {
    state.markets = []
    state.borrow = null
    state.loading = true
    render(<ForYouSection />)
    expect(screen.getAllByTestId("for-you-card-skeleton")).toHaveLength(3)

    cleanup()
    state.loading = false
    const { container } = render(<ForYouSection />)
    expect(container.innerHTML).toBe("")
  })

  it("opens the notifications panel from Show more, and leaves an open panel open", () => {
    const opened = vi.fn()
    const trigger = document.createElement("button")
    trigger.setAttribute("data-header-trigger", "notifications")
    trigger.setAttribute("aria-expanded", "false")
    trigger.addEventListener("click", opened)
    document.body.appendChild(trigger)

    render(<ForYouSection />)
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(opened).toHaveBeenCalledTimes(1)

    trigger.setAttribute("aria-expanded", "true")
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(opened).toHaveBeenCalledTimes(1)
  })
})
