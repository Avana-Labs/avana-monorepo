import type { ForYouCard } from "./for-you-model"

/**
 * The cards a fresh Sandbox wallet is offered (its $1M starter balances), drawn in the server's HTML so a phone
 * paints them at once instead of after the in-tab engine starts. The live cards replace them once they are in, as the
 * device's copy does on a real network. Re-capture when the Sandbox seed changes: open /portfolio in a new tab in
 * Sandbox and read each card's `card` prop.
 */
export const SANDBOX_STARTER_CARDS: readonly ForYouCard[] = [
  {
    kind: "offer",
    offer: {
      product: "lend",
      marketId: "aave",
      name: "AAVE",
      iconSymbols: ["AAVE"],
      ratePct: 7.56,
      tvlUsd: 4_595_652,
      held: { kind: "token", symbol: "AAVE", balance: 59.73494171092065 },
    },
  },
  {
    kind: "offer",
    offer: {
      product: "borrow",
      marketId: "meteora-damm-v2-bsol-sol",
      assetId: "meteora-damm-v2:usdt",
      name: "USDT",
      iconSymbols: ["USDT"],
      ratePct: 3.0111,
      tvlUsd: 1_914_929,
      held: { kind: "lp", pair: "bSOL/SOL" },
    },
  },
  {
    kind: "offer",
    offer: {
      product: "loop",
      marketId: "eth-usdt--usdt",
      name: "ETH/USDT",
      iconSymbols: ["ETH", "USDT"],
      ratePct: 34.8,
      tvlUsd: 7_421_482,
      // The wallet's own LP's name (it holds WETH/USDT LPs, matched to the ETH/USDT market), never the market's.
      held: { kind: "lp", pair: "WETH/USDT" },
    },
  },
]
