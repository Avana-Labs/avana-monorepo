import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x0000000000000000000000000000000000000a11"

type Market = {
  id: string
  product: "lend" | "borrow" | "loop" | "umbrella"
  name: string
  apyPct: number
  premiumPct?: number
  tvlUsd: number
  iconSymbols: string[]
}

const state = vi.hoisted(() => ({
  markets: [] as unknown[],
  loading: false,
  tokens: [] as unknown[],
  holdings: [] as unknown[],
  borrow: null as unknown,
  lend: null as unknown,
  loaded: true,
  points: 0,
  mode: null as string | null,
  pricesLive: true,
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/display-preferences", () => ({ useAmountDisplayPreferences: () => ({ showDollarAmounts: true }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => ({ walletId: WALLET }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useBorrowSessionContextOptional: () => state.borrow,
  useLendSessionContextOptional: () => state.lend,
}))
vi.mock("@/app/components/hot-markets/use-hot-markets", () => ({
  useHotMarkets: () => ({ markets: state.markets, loading: state.loading }),
}))
vi.mock("../use-depositable-tokens", () => ({
  useDepositableTokens: () => ({ tokens: state.tokens, holdings: state.holdings, loaded: state.loaded }),
}))
vi.mock("@/app/lib/rewards/use-wallet-rewards", () => ({ useWalletRewards: () => ({ availablePoints: state.points }) }))
vi.mock("@/app/lib/network-mode/client", () => ({
  useNetworkMode: () => state.mode,
  useNetworkModeUndeployed: () => false,
}))
vi.mock("@/app/components/token-icon", () => ({
  TokenIcon: ({ symbol, size }: { symbol: string; size?: string }) => <span data-token-icon={symbol} data-size={size} />,
}))
vi.mock("@/app/lib/token-icons", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/token-icons")>()),
  getTokenIconMeta: (symbol: string) => ({ symbol, iconUrl: symbol === "NOICON" ? undefined : `/icons/${symbol}.png` }),
}))
vi.mock("../use-live-prices", () => ({ usePricesLive: () => state.pricesLive }))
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
    positionsLoaded: true,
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
  state.lend = { positionsLoaded: true, state: { markets: {} } }
  state.loaded = true
  state.points = 0
  state.mode = null
  state.pricesLive = true
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

// P33: wireframe 4's For you: one card per product, each this wallet's best market there.
describe("For you", () => {
  it("shows three cards, Lend, Borrow and Loop, each with its rate, icon and market name, the whole card one link", () => {
    render(<ForYouSection />)
    expect(cards().map((card) => card.getAttribute("data-product"))).toEqual(["lend", "borrow", "loop"])
    // The market's name, as the trending rows title a market; the rate shows once, as the card's figure.
    expect(headline("lend")).toBe("GHO")
    expect(headline("borrow")).toBe("GHO")
    expect(headline("loop")).toBe("WETH/USDT")
    for (const card of cards()) {
      expect(card.textContent?.match(/\d+\.\d+%/g) ?? []).toHaveLength(1)
    }
    // The token or the pair itself, no tile, at 32px.
    const icons = Array.from(cardOf("loop")!.querySelectorAll("[data-token-icon]")).filter(
      (icon) => !icon.closest("[data-for-you-corner-mark]"),
    )
    expect(icons.map((icon) => icon.getAttribute("data-token-icon"))).toEqual(["WETH", "USDT"])
    expect(icons.map((icon) => icon.getAttribute("data-size"))).toEqual(["md", "md"])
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
    // The card has no text button: its link names the action, the market and the rate.
    const names = cards().map((card) => card.querySelector("a")?.getAttribute("aria-label"))
    expect(names[0]).toMatch(/^Deposit GHO, \d+\.\d+% Deposit APY$/)
    expect(names[1]).toMatch(/^Borrow GHO, \d+\.\d+% Borrow APY$/)
    expect(names[2]).toMatch(/^Loop WETH\/USDT, \d+\.\d+% Net APY$/)
    for (const card of cards()) expect(card.querySelector("button")).toBeNull()
  })

  it("picks the wallet's own markets: the token it holds, and the pool and Loop of the LP it holds", () => {
    state.tokens = [{ marketId: "usdc", symbol: "USDC", balance: 12_000, valueUsd: 12_000, apyPct: 4.85 }]
    state.holdings = [{ symbol: "USDC", balance: 12_000, valueUsd: 12_000 }]
    state.borrow = borrowSession({ "pool-usdc-usdt": 1_000_000n })
    render(<ForYouSection />)
    expect(headline("lend")).toContain("USDC")
    expect(cardOf("lend")).toHaveTextContent("You hold {amount} {symbol}".replace("{amount}", "12,000.00").replace("{symbol}", "USDC"))
    // The Borrow list's APY for a 4.40% APR (22 Dec review: the card quoted the APR beside Borrow's APY).
    expect(cardOf("borrow")).toHaveTextContent("4.50%")
    expect(cardOf("borrow")).toHaveTextContent("Your {pair} LP".replace("{pair}", "USDC/USDT"))
    expect(headline("loop")).toContain("USDC/USDT")
  })

  // Review 22 Dec: the Deposit card promoted EURC 2.61% while the wallet held GHO at 5.18% and USDC at 4.80%.
  it("offers the best deposit for a token the wallet holds, at the rate Earn quotes for it", () => {
    state.markets = [...LEND, market({ id: "eurc", product: "lend", name: "EURC", apyPct: 2.61 })]
    state.tokens = [
      { marketId: "eurc", symbol: "EURC", balance: 5_000, valueUsd: 5_500, apyPct: 2.61 },
      { marketId: "gho-core", symbol: "GHO", balance: 20_000, valueUsd: 20_000, apyPct: 5.18 },
      { marketId: "usdc-core", symbol: "USDC", balance: 25_000, valueUsd: 25_000, apyPct: 4.8 },
    ]
    state.holdings = [{ symbol: "USDC", balance: 25_000, valueUsd: 25_000 }]
    render(<ForYouSection />)
    expect(headline("lend")).toBe("GHO")
    expect(cardOf("lend")!.querySelector("[data-for-you-rate]")?.textContent).toBe("5.18%")
    expect(cardOf("lend")?.querySelector("a")?.getAttribute("href")).toBe("/actions/lend/deposit?market=gho-core&return=%2Fportfolio")
  })

  it("says why a fallback is offered, and never offers a market without its icon", () => {
    state.markets = [...LEND, market({ id: "loop-x", product: "loop", name: "WETH/NOICON", apyPct: 99 }), ...LOOPS]
    render(<ForYouSection />)
    expect(cardOf("lend")).toHaveTextContent("Highest APY")
    expect(cardOf("borrow")).toHaveTextContent("Lowest borrow rate")
    expect(headline("loop")).toContain("WETH/USDT")
  })

  it("opens on the rate, 26px in brand cyan at the normal weight, over its label", () => {
    state.markets = [...LEND, LOOPS[0]]
    render(<ForYouSection />)
    const figure = cardOf("loop")!.querySelector("[data-for-you-rate]")!
    expect(figure.textContent).toBe("70.80%")
    expect(figure.className).toContain("text-brand")
    expect(figure.className).toContain("text-[26px]")
    expect(figure.className).toContain("font-normal")
    expect(figure.className).toContain("leading-none")
    // The rate comes first in the card, after the decorative corner mark.
    expect(cardOf("loop")!.querySelector("a > :not([data-for-you-corner-mark])")).toBe(figure)
    expect(cardOf("loop")).toHaveTextContent("Net APY")
    // S7-20: a rate is the rate; no "Preview" beside it.
    expect(cardOf("loop")).not.toHaveTextContent("Preview")
  })

  it("keeps the name and the reason whole, never cut (S7-75)", () => {
    render(<ForYouSection />)
    for (const card of cards()) {
      expect(card.querySelector("h3")?.className).not.toContain("truncate")
      expect(card.querySelector("h3 + p")?.className).not.toContain("truncate")
    }
  })

  // UX7: no round arrow; the card's token, large, fills its top-right corner instead, sharp (Josue, 5 Dec: no blur).
  // UX27 (Josue, 5 Dec): under it the same token blurred into a halo of its colours, both behind the card's words.
  it("puts the card's token large and sharp in its top-right corner over a halo of its colours, with no arrow", () => {
    render(<ForYouSection />)
    for (const card of cards()) {
      expect(card.querySelector(".rounded-full.bg-brand")).toBeNull()
      const mark = card.querySelector("[data-for-you-corner-mark]")!
      expect(mark.getAttribute("aria-hidden")).toBe("true")
      expect(mark.className).toContain("pointer-events-none")
      expect(mark.className).toContain("-z-10")
      const token = mark.querySelector("[data-for-you-corner-token]")!
      expect(token.className).toContain("-right-5")
      expect(token.className).toContain("-top-5")
      expect(token.className).not.toMatch(/blur/)
      expect(token.className).not.toMatch(/opacity-/)
      expect(token.querySelector("[data-token-icon]")).not.toBeNull()
      const wash = mark.querySelector("[data-for-you-wash]")!
      expect(wash.className).toMatch(/blur-\[\d{2}px\]/)
      // Style 2, Corner halo (Josue, 5 Dec): the halo stays in the corner of a white card with a faint shadow; the card
      // is a tile of the gray panel (the page's white, a step above the panel in dark).
      expect(wash.className).toContain("-right-16")
      expect(wash.className).toContain("-top-16")
      const surface = card.querySelector("a")!.className.split(" ")
      expect(surface).toEqual(expect.arrayContaining(["bg-background", "dark:bg-surface-raised"]))
      expect(surface).not.toContain("bg-card")
      expect(surface.some((name) => name.startsWith("shadow-["))).toBe(true)
      expect(wash.querySelector("[data-token-icon]")).not.toBeNull()
    }
    expect(cardOf("loop")!.querySelector("[data-for-you-corner-mark] [data-token-icon]")?.getAttribute("data-token-icon")).toBe("WETH")
  })

  it("holds three placeholders while the markets load, then always three cards, with no market at all", () => {
    state.markets = []
    state.borrow = null
    state.loading = true
    render(<ForYouSection />)
    expect(screen.getAllByTestId("for-you-card-skeleton")).toHaveLength(3)

    cleanup()
    state.loading = false
    render(<ForYouSection />)
    expect(screen.queryByTestId("for-you-card-skeleton")).toBeNull()
    expect(cards().map((card) => card.getAttribute("data-product"))).toEqual(["loop", "umbrella", "swap"])
    expect(cardOf("loop")?.querySelector("a")?.getAttribute("href")).toBe("/loop")
    expect(cardOf("umbrella")?.querySelector("a")?.getAttribute("href")).toBe("/umbrella")
    expect(cardOf("swap")?.querySelector("a")?.getAttribute("href")).toBe("/swap")
  })

  // Josue (21 Dec 2026): on a refresh the strip showed generic cards, then swapped to the wallet's own.
  it("holds the placeholders until the wallet's balances and positions are in, then draws its own cards once", () => {
    state.holdings = [{ symbol: "USDC", balance: 500, valueUsd: 500 }]
    for (const pending of [
      () => (state.loaded = false),
      () => (state.borrow = { ...borrowSession(), positionsLoaded: false }),
      () => (state.lend = { positionsLoaded: false, state: { markets: {} } }),
    ]) {
      pending()
      render(<ForYouSection />)
      expect(screen.getAllByTestId("for-you-card-skeleton")).toHaveLength(3)
      expect(screen.queryAllByRole("article")).toHaveLength(0)
      cleanup()
      state.loaded = true
      state.borrow = borrowSession()
      state.lend = { positionsLoaded: true, state: { markets: {} } }
    }
    render(<ForYouSection />)
    expect(screen.queryByTestId("for-you-card-skeleton")).toBeNull()
    expect(cards()).toHaveLength(3)
  })

  // C40 (Josue, 8 Dec 2026): on a new network every supply APY is 0%, so a wallet with one lend deposit saw only the
  // Borrow card and empty space.
  it("fills a new network's strip to three: Borrow, then Loop and Umbrella named by their action where no rate earns", () => {
    state.markets = [
      market({ id: "usdc", product: "lend", name: "USDC", apyPct: 0 }),
      market({ id: "loop-usdc-usdt", product: "loop", name: "USDC/USDT", apyPct: 0 }),
      market({ id: "stk-gho", product: "umbrella", name: "GHO", apyPct: 0 }),
    ]
    state.borrow = borrowSession({ "pool-usdc-usdt": 1_000_000n })
    render(<ForYouSection />)
    expect(cards().map((card) => card.getAttribute("data-product"))).toEqual(["borrow", "loop", "umbrella"])
    expect(cardOf("borrow")).toHaveTextContent("Your {pair} LP".replace("{pair}", "USDC/USDT"))
    expect(cardOf("loop")!.querySelector("[data-for-you-rate]")?.textContent).toBe("Loop")
    expect(headline("loop")).toBe("USDC/USDT")
    expect(cardOf("loop")?.querySelector("a")?.getAttribute("href")).toBe("/actions/loop/loop?market=loop-usdc-usdt&return=%2Fportfolio")
    expect(cardOf("umbrella")!.querySelector("[data-for-you-rate]")?.textContent).toBe("Stake")
    // Every card is the same card: one link, the figure first, the token in the corner.
    for (const card of cards()) {
      expect(card.querySelectorAll("a")).toHaveLength(1)
      expect(card.querySelector("a > :not([data-for-you-corner-mark])")?.hasAttribute("data-for-you-rate")).toBe(true)
      expect(card.textContent).not.toMatch(/0\.00%/)
    }
  })

  it("offers a brand-new empty wallet test tokens, and a wallet with points its rewards", () => {
    state.markets = []
    state.borrow = null
    state.mode = "ethereum-sepolia"
    render(<ForYouSection />)
    expect(cards().map((card) => card.getAttribute("data-product"))).toEqual(["faucet", "loop", "umbrella"])
    expect(cardOf("faucet")?.querySelector("a")?.getAttribute("href")).toBe("/onboarding")

    cleanup()
    state.holdings = [{ symbol: "USDC", balance: 50, valueUsd: 50 }]
    state.points = 1_250
    state.markets = [market({ id: "stk-gho", product: "umbrella", name: "GHO", apyPct: 6.1 })]
    render(<ForYouSection />)
    expect(cards().map((card) => card.getAttribute("data-product"))).toEqual(["loop", "umbrella", "rewards"])
    expect(cardOf("umbrella")!.querySelector("[data-for-you-rate]")?.textContent).toBe("6.10%")
    expect(cardOf("rewards")!.querySelector("[data-for-you-rate]")?.textContent).toBe("1,250")
  })

  // 21 Dec (Josue): no "Show more"; the cards sit in one gray panel, loading or not. 23 Dec (Josue): on a phone a small
  // "For you" title and Loop Featured's arrows sit above it and the panel shows one card at a time; from md neither shows.
  it("draws its cards in one gray panel, with a phone-only title and arrows, loading or not", () => {
    for (const loading of [true, false]) {
      state.loading = loading
      render(<ForYouSection />)
      const section = screen.getByTestId("portfolio2-for-you")
      expect(section.getAttribute("aria-label")).toBe("For you")
      const panel = screen.getByTestId("portfolio2-for-you-panel")
      expect(panel.className.split(" ")).toEqual(expect.arrayContaining(["bg-card", "rounded-radius-lg", "p-3.5"]))
      const header = screen.getByTestId("portfolio2-for-you-header")
      expect(header.className.split(" ")).toContain("md:hidden")
      expect(screen.getByRole("heading", { level: 2, name: "For you" }).closest('[data-testid="portfolio2-for-you-header"]')).toBe(header)
      expect(screen.getByRole("button", { name: "Previous card" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Next card" })).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
      expect(panel.querySelectorAll("li")).toHaveLength(3)
      cleanup()
    }
  })

  it("shows one card at a time on a phone, stopping on each, and three across from md", () => {
    render(<ForYouSection />)
    const scroller = screen.getByTestId("portfolio2-for-you-scroller")
    expect(scroller.className.split(" ")).toEqual(
      expect.arrayContaining(["max-md:overflow-x-auto", "max-md:snap-x", "max-md:snap-mandatory"]),
    )
    expect(scroller.querySelector("ul")!.className.split(" ")).toEqual(
      expect.arrayContaining(["flex", "md:grid", "md:grid-cols-3"]),
    )
    for (const slot of scroller.querySelectorAll("li")) {
      expect(slot.className.split(" ")).toEqual(
        expect.arrayContaining(["w-full", "shrink-0", "snap-start", "snap-always", "md:w-auto"]),
      )
    }
  })

  // Josue, 23 Dec ("it just keeps changing"): a refresh drew the Sandbox's starter picks (7.56% AAVE), then a half-read
  // set ("Lowest borrow rate"), then the wallet's own. The cards draw once, with the hero, and never a stand-in.
  it("shows the grey frame until the hero is ready, then the wallet's own cards, with no stand-in set before them", async () => {
    const { renderToString } = await import("react-dom/server")
    state.mode = "sandbox"
    state.loading = true
    expect(renderToString(<ForYouSection />)).toContain("for-you-card-skeleton")
    render(<ForYouSection />)
    expect(screen.getAllByTestId("for-you-card-skeleton")).toHaveLength(3)
    cleanup()
    state.loading = false
    render(<ForYouSection ready={false} />)
    expect(screen.getAllByTestId("for-you-card-skeleton")).toHaveLength(3)
    cleanup()
    render(<ForYouSection ready />)
    expect(screen.queryAllByTestId("for-you-card-skeleton")).toHaveLength(0)
    expect(cards()).toHaveLength(3)
  })

  it("waits for the live prices before it draws a wallet's own cards", () => {
    state.pricesLive = false
    // A network no earlier case kept cards for on this device.
    state.mode = "base-sepolia"
    render(<ForYouSection />)
    expect(screen.getAllByTestId("for-you-card-skeleton")).toHaveLength(3)
  })

  // The card keeps the Loop market's own name, as Hot markets, Loop and Ask AI call it (review, 22 Dec: titled
  // "WETH/USDT" there), and its reason names that same pair: "Your WETH/USDT LP" under an "ETH/USDT" card read as a
  // different pool (re-check 23 Dec, P2, which settles the 22 Dec audit's opposite wording).
  it("names one pair on a Loop card: the market's own name, in the title and in the reason", () => {
    state.markets = [...LEND, market({ id: "eth-usdt--usdt", product: "loop", name: "ETH/USDT", apyPct: 34.8 })]
    const session = borrowSession({ "pool-weth-usdt": 1_000_000n })
    state.borrow = {
      ...session,
      marketSummaries: [
        ...session.marketSummaries,
        { id: "pool-weth-usdt", tvlUsd: 1_000_000, visuals: [{ symbol: "WETH" }, { symbol: "USDT" }] },
      ],
    }
    render(<ForYouSection />)
    expect(headline("loop")).toBe("ETH/USDT")
    expect(cardOf("loop")).toHaveTextContent("Your {pair} LP".replace("{pair}", "ETH/USDT"))
    expect(cardOf("loop")?.querySelector("a")?.getAttribute("href")).toBe("/actions/loop/loop?market=eth-usdt--usdt&return=%2Fportfolio")
    expect(cardOf("loop")).not.toHaveTextContent("WETH/USDT")
  })

  // Re-check 23 Dec (P2, a repeat): the Borrow card read "1.94% Borrow APY WETH" with no green "+X%". The card took its
  // rate from the Borrow list's row for the asset, which carries a range over the Spoke's pools and no premium of its
  // own, so the pool's premium was never read. It shows the base APY and the pool's own "+X%", as the Borrow action does.
  it("shows the Borrow card's base APY with the pool's own green premium", () => {
    const session = borrowSession({ "pool-weth-usdc": 1_000_000n })
    state.borrow = {
      ...session,
      // The list's row for the asset: no premium of its own (what the card used to read).
      borrowableAssets: [{ id: "gho", symbol: "GHO", borrowApr: 3 }],
      // The pool's row: the base 3.00% APR × (1 + 30%), 0.90 of it the premium.
      getBorrowableAssetsForMarket: () => [{ id: "gho", symbol: "GHO", borrowApr: 3.9, riskPremiumAprPct: 0.9 }],
    }
    render(<ForYouSection />)
    const card = cardOf("borrow")!
    // APY(3.00%) = 3.05%, APY(3.90%) = 3.98%: the base, and the 0.93 points the premium adds.
    expect(card.querySelector("[data-for-you-rate]")?.textContent).toBe("3.05%")
    expect(card.querySelector("[data-testid=risk-premium-label]")?.textContent).toContain("+0.93%")
  })

  // QA 23 Dec: the Deposit card read "5.05% Deposit APY", GHO's 4.06% and its 0.99% premium together, with no green
  // line, beside Earn's 4.06% +0.99% and the Borrow card's "1.94% +0.29%". It shows the base APY and the green "+X%".
  it("shows the Deposit card's base APY with the green premium, as Earn quotes the held token", () => {
    state.markets = []
    state.tokens = [{ marketId: "gho-core", symbol: "GHO", balance: 20_000, valueUsd: 20_000, apyPct: 5.05 }]
    state.holdings = [{ symbol: "GHO", balance: 20_000, valueUsd: 20_000 }]
    state.lend = {
      positionsLoaded: true,
      state: { markets: { "gho-core": { supplyApy: 0.0505, riskPremiumApy: 0.0099 } } },
    }
    render(<ForYouSection />)
    const card = cardOf("lend")!
    expect(card.querySelector("[data-for-you-rate]")?.textContent).toBe("4.06%")
    expect(card.querySelector("[data-testid=risk-premium-label]")?.textContent).toContain("+0.99%")
    expect(card).not.toHaveTextContent("5.05%")
  })

  it("shows a fallback Deposit card's green premium from its Hot markets row", () => {
    state.markets = [market({ id: "usdc", product: "lend", name: "USDC", apyPct: 3.63, premiumPct: 0.89 })]
    render(<ForYouSection />)
    const card = cardOf("lend")!
    expect(card.querySelector("[data-for-you-rate]")?.textContent).toBe("3.63%")
    expect(card.querySelector("[data-testid=risk-premium-label]")?.textContent).toContain("+0.89%")
  })

  it("shows this wallet's last cards at once on the next visit, then the live ones", () => {
    state.mode = "sepolia"
    render(<ForYouSection />)
    const before = cards().map((card) => card.textContent)
    cleanup()
    state.loading = true
    render(<ForYouSection />)
    expect(screen.queryByTestId("for-you-card-skeleton")).toBeNull()
    expect(cards().map((card) => card.textContent)).toEqual(before)
    window.localStorage.clear()
  })
})
