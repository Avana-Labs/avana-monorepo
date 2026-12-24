import { describe, expect, it } from "vitest"
import {
  FOR_YOU_CARD_COUNT,
  fillForYouCards,
  forYouCardTopic,
  forYouFallbacks,
  heldSymbolKey,
  pairKey,
  pickForYouOffer,
  type ForYouCard,
  type ForYouOffer,
  type ForYouWallet,
} from "../for-you-model"

const FLOOR = 50_000
const withIcon = (symbol: string) => symbol !== "NOICON"

function offer(partial: Partial<ForYouOffer> & Pick<ForYouOffer, "product" | "marketId" | "ratePct">): ForYouOffer {
  return {
    name: partial.marketId.toUpperCase(),
    iconSymbols: [partial.marketId.toUpperCase()],
    tvlUsd: 1_000_000,
    ...partial,
  }
}

// P33: one card per product, each the best market for this wallet there.
describe("For you offers", () => {
  it("offers Lend's and Loop's highest rate among the markets the wallet holds, before any better one it does not", () => {
    const offers = [
      offer({
        product: "lend",
        marketId: "usdc",
        ratePct: 4.85,
        held: { kind: "token", symbol: "USDC", balance: 12_000 },
      }),
      offer({ product: "lend", marketId: "dai", ratePct: 3.1, held: { kind: "token", symbol: "DAI", balance: 50 } }),
      offer({ product: "lend", marketId: "gho", ratePct: 9.5 }),
      offer({ product: "loop", marketId: "weth-usdc", ratePct: 18.6 }),
      offer({ product: "loop", marketId: "usdc-usdt", ratePct: 12.4, held: { kind: "lp", pair: "USDC/USDT" } }),
    ]
    expect(pickForYouOffer(offers, "lend", withIcon, FLOOR)?.marketId).toBe("usdc")
    expect(pickForYouOffer(offers, "loop", withIcon, FLOOR)?.marketId).toBe("usdc-usdt")
  })

  it("offers Borrow's lowest rate", () => {
    const offers = [
      offer({
        product: "borrow",
        marketId: "pool-a",
        assetId: "gho",
        ratePct: 4.2,
        held: { kind: "lp", pair: "WETH/USDC" },
      }),
      offer({
        product: "borrow",
        marketId: "pool-b",
        assetId: "gho",
        ratePct: 3.9,
        held: { kind: "lp", pair: "USDC/USDT" },
      }),
      offer({ product: "borrow", marketId: "pool-c", assetId: "gho", ratePct: 1.0 }),
    ]
    expect(pickForYouOffer(offers, "borrow", withIcon, FLOOR)).toMatchObject({ marketId: "pool-b", ratePct: 3.9 })
  })

  // QA 23 Dec: the Deposit card now shows the base APY with its green "+X%"; it still offers the deposit that earns most.
  it("ranks a deposit by what it earns, its base APY and premium together", () => {
    const offers = [
      offer({ product: "lend", marketId: "usdc", ratePct: 4.1, premiumPct: 0.2 }),
      offer({ product: "lend", marketId: "gho", ratePct: 4.06, premiumPct: 0.99 }),
    ]
    expect(pickForYouOffer(offers, "lend", withIcon, FLOOR)).toMatchObject({ marketId: "gho", ratePct: 4.06, premiumPct: 0.99 })
  })

  it("falls back to the product's best market, preferring those deep enough for Hot markets", () => {
    const offers = [
      offer({ product: "lend", marketId: "thin", ratePct: 40, tvlUsd: 900 }),
      offer({ product: "lend", marketId: "usdc", ratePct: 4.85 }),
      offer({ product: "lend", marketId: "weth", ratePct: 2.1 }),
      offer({ product: "borrow", marketId: "thin-pool", ratePct: 0.5, tvlUsd: 10 }),
    ]
    expect(pickForYouOffer(offers, "lend", withIcon, FLOOR)?.marketId).toBe("usdc")
    // With nothing deep enough, any market.
    expect(pickForYouOffer(offers, "borrow", withIcon, FLOOR)?.marketId).toBe("thin-pool")
    expect(pickForYouOffer(offers, "loop", withIcon, FLOOR)).toBeNull()
  })

  // C31 (Josue, 7 Dec 2026): on Sepolia no one had borrowed yet, so the held USDC market's true 0.00% supply APY and a
  // Loop's 0.00% Net APY were offered as cards that told the wallet nothing.
  it("never offers a 0% market, even one the wallet holds, and leaves the card out when nothing earns", () => {
    const offers = [
      offer({
        product: "lend",
        marketId: "usdc",
        ratePct: 0,
        held: { kind: "token", symbol: "USDC", balance: 25_000 },
      }),
      offer({ product: "lend", marketId: "gho", ratePct: 2.1 }),
      offer({
        product: "loop",
        marketId: "gho-usdc",
        ratePct: 0,
        held: { kind: "token", symbol: "USDC", balance: 25_000 },
      }),
      offer({ product: "borrow", marketId: "pool-a", assetId: "usdc", ratePct: 0 }),
    ]
    expect(pickForYouOffer(offers, "lend", withIcon, FLOOR)?.marketId).toBe("gho")
    expect(pickForYouOffer(offers, "loop", withIcon, FLOOR)).toBeNull()
    expect(pickForYouOffer(offers, "borrow", withIcon, FLOOR)).toBeNull()
  })

  it("never offers a market whose icon is missing or whose rate is unknown", () => {
    const offers = [
      offer({ product: "loop", marketId: "best", ratePct: 70.8, iconSymbols: ["WETH", "NOICON"] }),
      offer({ product: "loop", marketId: "nan", ratePct: Number.NaN }),
      offer({ product: "loop", marketId: "none", ratePct: 9, iconSymbols: [] }),
      offer({ product: "loop", marketId: "ok", ratePct: 12.4, iconSymbols: ["USDC", "USDT"] }),
    ]
    expect(pickForYouOffer(offers, "loop", withIcon, FLOOR)?.marketId).toBe("ok")
  })

  it("compares a wallet's tokens and pairs with the markets' whatever the case, the order or native ETH", () => {
    expect(heldSymbolKey(" eth ")).toBe("WETH")
    expect(heldSymbolKey("usdc")).toBe("USDC")
    expect(pairKey(["USDC", "ETH"])).toBe(pairKey(["weth", "usdc"]))
  })
})

// C40 (Josue, 8 Dec 2026): a new wallet with one lend deposit saw one card and empty space. Always three.
describe("For you fill", () => {
  const card = (product: ForYouOffer["product"], marketId: string): ForYouCard => ({
    kind: "offer",
    offer: offer({ product, marketId, ratePct: 5 }),
  })
  const EMPTY: ForYouWallet = { holdings: [], availablePoints: 0, faucet: false }
  const topics = (cards: readonly ForYouCard[]) => cards.map(forYouCardTopic)

  it.each([
    ["no", []],
    ["one", [card("borrow", "pool-a")]],
    ["two", [card("lend", "usdc"), card("borrow", "pool-a")]],
    ["three", [card("lend", "usdc"), card("borrow", "pool-a"), card("loop", "weth-usdc")]],
    ["four", [card("lend", "usdc"), card("borrow", "pool-a"), card("loop", "weth-usdc"), card("umbrella", "gho")]],
  ])("shows three cards with %s personal suggestions, the wallet's own first, never two on one topic", (_, personal) => {
    for (const offers of [[], [offer({ product: "loop", marketId: "weth-usdc", ratePct: 18 })]]) {
      const cards = fillForYouCards(personal, forYouFallbacks(offers, EMPTY, withIcon, FLOOR))
      expect(cards).toHaveLength(FOR_YOU_CARD_COUNT)
      expect(new Set(topics(cards)).size).toBe(FOR_YOU_CARD_COUNT)
      expect(cards.slice(0, Math.min(personal.length, 3))).toEqual(personal.slice(0, 3))
    }
  })

  it("never shows the same market twice: a personal Loop keeps the fallback Loop out", () => {
    const loop = offer({ product: "loop", marketId: "weth-usdc", ratePct: 18 })
    const cards = fillForYouCards([{ kind: "offer", offer: loop }], forYouFallbacks([loop], EMPTY, withIcon, FLOOR))
    expect(topics(cards)).toEqual(["loop", "umbrella", "swap"])
  })

  it("offers test tokens first to an empty wallet on a faucet network, and only once its balances have loaded", () => {
    const faucet = { ...EMPTY, faucet: true }
    expect(topics(fillForYouCards([card("borrow", "pool-a")], forYouFallbacks([], faucet, withIcon, FLOOR)))).toEqual([
      "borrow",
      "faucet",
      "loop",
    ])
    const loading = forYouFallbacks([], { ...faucet, holdings: null }, withIcon, FLOOR)
    expect(topics(loading)).not.toContain("faucet")
    const funded = { ...faucet, holdings: [{ symbol: "USDC", balance: 10, valueUsd: 10 }] }
    expect(topics(forYouFallbacks([], funded, withIcon, FLOOR))).not.toContain("faucet")
  })

  it("quotes Loop and Umbrella at their rate when they earn, else names their deepest market, and swaps the largest token", () => {
    const offers = [
      offer({ product: "loop", marketId: "thin", ratePct: 0, tvlUsd: 10 }),
      offer({ product: "loop", marketId: "deep", ratePct: 0, tvlUsd: 9_000_000 }),
      offer({ product: "umbrella", marketId: "gho", ratePct: 6.2 }),
    ]
    const wallet = { ...EMPTY, holdings: [{ symbol: "WETH", balance: 2, valueUsd: 6_000 }], availablePoints: 120 }
    const fallbacks = forYouFallbacks(offers, wallet, withIcon, FLOOR)
    expect(fallbacks).toEqual([
      { kind: "action", action: { kind: "loop", marketId: "deep", name: "DEEP", iconSymbols: ["DEEP"] } },
      { kind: "offer", offer: offers[2] },
      { kind: "action", action: { kind: "rewards", points: 120 } },
      { kind: "action", action: { kind: "swap", symbol: "WETH", held: { symbol: "WETH", balance: 2 } } },
    ])
    expect(forYouFallbacks([], EMPTY, withIcon, FLOOR).at(-1)).toEqual({ kind: "action", action: { kind: "swap", symbol: "GHO" } })
  })
})
