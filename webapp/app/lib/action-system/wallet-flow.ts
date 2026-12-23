import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionAmount, formatActionUsd } from "@/app/lib/action-system/formatters"

/** An amount of one token and what it is worth. */
export type TokenFigure = { symbol: string; amount: number; usd: number }

/** What an action moves in and out of the wallet, before any fee is taken from it. */
export type WalletFlow = {
  sends?: readonly TokenFigure[]
  receives?: readonly TokenFigure[]
  /** The LP NFT that leaves or comes back, by its pair ("USDC / USDT"). */
  lpSent?: string | null
  lpReceived?: string | null
  /** What that LP is worth (USD), stated beside its pair: "USDC / USDT LP ($4,000.00)" (F3). */
  lpSentUsd?: number | null
  lpReceivedUsd?: number | null
  /** Every fee the batch pays: a borrow that pledges first pays two. */
  fees?: readonly TokenFigure[]
  /** The fees in dollars, where their token is not known (Sandbox's pledge and Remove). */
  feesUsd?: number
}

/**
 * "999.00 DAI", "1.98 USDC", "0.000712 ETH": two decimals, as every token amount in the app reads (22 Dec review: a
 * Deposit fee of "54.6037 USDT" and a Swap of "2,497.1 USDT"); six for an amount under a hundredth, so dust still shows.
 */
export function tokenFigure(amount: number, symbol: string): string {
  if (Number.isFinite(amount) && amount >= 0.01)
    return `${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`
  return formatActionAmount(amount, symbol, 6)
}

/** A cost in dollars to the cent; "<$0.01" for one under a cent, so a fee paid never reads as none. */
export function feeUsdLabel(usd: number): string {
  return usd > 0 && usd < 0.01 ? `<${formatActionUsd(0.01, { exact: true })}` : formatActionUsd(usd, { exact: true })
}

/** One figure per token, in the order each token first appears. */
function bySymbol(figures: readonly TokenFigure[]): TokenFigure[] {
  const totals = new Map<string, TokenFigure>()
  for (const figure of figures) {
    const seen = totals.get(figure.symbol)
    totals.set(
      figure.symbol,
      seen ? { ...seen, amount: seen.amount + figure.amount, usd: seen.usd + figure.usd } : { ...figure },
    )
  }
  return [...totals.values()]
}

/** Under a millionth of a token: a float's remainder, not a transfer. */
const NOTHING = 1e-6

/**
 * The "You send", "You receive" and fee rows of a review and its receipt, as the wallet's balances change: a fee in
 * the token received comes out of it (1,000 DAI withdrawn lands 999), one in the token sent goes on top (1,000
 * deposited takes 1,001). "You send" is left out when the fee is all that leaves, since its own row says so.
 */
export function walletFlowUi(
  flow: WalletFlow,
): Pick<ActionPreviewUi, "walletSends" | "walletReceives" | "platformFeeLabel" | "platformFeeUsd" | "platformFeeTokens"> {
  const fees = bySymbol(flow.fees ?? []).filter((fee) => fee.amount > 0)
  const net = bySymbol([
    ...(flow.receives ?? []),
    ...[...(flow.sends ?? []), ...fees].map((out) => ({ ...out, amount: -out.amount, usd: -out.usd })),
  ])
  const incoming = net.filter((figure) => figure.amount > NOTHING).map((figure) => tokenFigure(figure.amount, figure.symbol))
  const outgoing = net.filter((figure) => figure.amount < -NOTHING).map((figure) => tokenFigure(-figure.amount, figure.symbol))
  const lp = (pair: string | null | undefined, usd?: number | null) => {
    if (!pair) return []
    const name = /\bLP$/.test(pair) ? pair : `${pair} LP`
    return [usd != null && Number.isFinite(usd) && usd > 0 ? `${name} (${formatActionUsd(usd, { exact: true })})` : name]
  }
  const sends = (flow.sends?.some((figure) => figure.amount > 0) ?? false) || Boolean(flow.lpSent)
  const receives = [...lp(flow.lpReceived, flow.lpReceivedUsd), ...incoming]
  const usd = fees.reduce((sum, fee) => sum + fee.usd, 0) + (flow.feesUsd ?? 0)
  // A fee known only in dollars beside one known in tokens: the tokens alone would understate it.
  const tokens = flow.feesUsd ? "" : fees.map((fee) => tokenFigure(fee.amount, fee.symbol)).join(" + ")
  return {
    ...(sends ? { walletSends: [...lp(flow.lpSent, flow.lpSentUsd), ...outgoing].join(" + ") } : {}),
    ...(receives.length > 0 ? { walletReceives: receives.join(" + ") } : {}),
    platformFeeUsd: usd,
    ...(tokens ? { platformFeeTokens: tokens } : {}),
    platformFeeLabel: tokens ? `${tokens} (${feeUsdLabel(usd)})` : feeUsdLabel(usd),
  }
}
