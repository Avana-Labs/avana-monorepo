import type { OwnDeposit } from "@/app/lib/lend-system/own-deposits"

/**
 * The Earn deposits every new Sandbox session opens with, in dollars. An Earn page counts them from its first render,
 * on the server too, so its totals do not rise a few seconds later when the session is read. Kept equal to the engine's
 * own plan by `starter-deposits.test.ts`.
 */
export const STARTER_LEND_DEPOSITS: ReadonlyArray<OwnDeposit & { amountUsd: number }> = [
  { marketId: "arb", amount: 0, amountUsd: 23041.32 },
  { marketId: "cbeth", amount: 0, amountUsd: 26299.54 },
  { marketId: "frxusd", amount: 0, amountUsd: 52239.02 },
  { marketId: "ldo", amount: 0, amountUsd: 38412.41 },
  { marketId: "reth", amount: 0, amountUsd: 45726.6 },
  { marketId: "tsla", amount: 0, amountUsd: 33767.79 },
  { marketId: "usdt", amount: 0, amountUsd: 54543.62 },
  { marketId: "wsteth", amount: 0, amountUsd: 25969.7 },
]
