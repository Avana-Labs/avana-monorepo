import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionAmount, formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatNumber } from "@/app/lib/currency/format"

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
  // One token formatter for the whole app: formatActionAmount (two decimals in the viewer's digits, dust kept).
  return formatActionAmount(amount, symbol, 6)
}

/**
 * A small amount (under 1 token) to 4 significant digits, a larger one as `tokenFigure`: two fees of 0.0028 and 0.0066
 * ETH both read "0.01 ETH" beside $8.59 and $19.93 (23 Dec review).
 */
export function smallTokenFigure(amount: number, symbol: string): string {
  const abs = Math.abs(amount)
  if (!(abs > 0 && abs < 1)) return tokenFigure(amount, symbol)
  // Never fewer than 2 decimals ("0.50 ETH", "0.002834 ETH").
  const significant = Number(abs.toPrecision(4))
  const body = significant >= 0.01 && (String(significant).split(".")[1]?.length ?? 0) <= 2
    ? formatNumber(significant, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : formatNumber(significant, { maximumFractionDigits: 6 })
  return `${amount < 0 ? "-" : ""}${body} ${symbol}`
}

/** A cost in dollars to the cent; "<$0.01" for one under a cent, so a fee paid never reads as none. */
export function feeUsdLabel(usd: number): string {
  return usd > 0 && usd < 0.01 ? `<${formatActionUsd(0.01, { exact: true })}` : formatActionUsd(usd, { exact: true })
}

/** "1.70 USDC", not "1.70 USDC ($1.70)": a dollar token's fee is one figure; any other keeps both ("0.0007 WETH ($1.72)"). */
export function feeText(tokens: string | null | undefined, money: string): string {
  if (!tokens) return money
  const digits = (text: string) => Number(text.replace(/\D/g, ""))
  const single = !tokens.includes(" + ") && /\d[.,]\d{2}\s/.test(tokens) && /\d[.,]\d{2}(\D|$)/.test(money)
  return single && Math.abs(digits(tokens.split(/\s/)[0]!) - digits(money)) <= 1 ? tokens : `${tokens} (${money})`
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

/** A fee in its token: a dollar token to the cent ("0.85 USDC", not "0.8514 USDC ($0.85)"), any other as it reads. */
const feeFigure = (fee: TokenFigure) =>
  fee.amount >= 0.01 && Math.abs(fee.amount - fee.usd) <= fee.usd * 0.02
    ? tokenFigure(fee.amount, fee.symbol)
    : smallTokenFigure(fee.amount, fee.symbol)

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
  // Under one token to four significant digits, as "You send" reads: a Remove's 0.0051 WBTC read "0.01 WBTC".
  const incoming = net.filter((figure) => figure.amount > NOTHING).map((figure) => smallTokenFigure(figure.amount, figure.symbol))
  // A fee in a token the action does not otherwise send (a pledge's 8.08 USDC beside its LP) stays on the fee's own row:
  // in "You send" too it made the line run long and said the fee twice (Josue, 23 Dec).
  const sentSymbols = new Set((flow.sends ?? []).filter((figure) => figure.amount > 0).map((figure) => figure.symbol))
  const outgoing = net
    .filter((figure) => figure.amount < -NOTHING && sentSymbols.has(figure.symbol))
    .map((figure) => smallTokenFigure(-figure.amount, figure.symbol))
  const lp = (pair: string | null | undefined, usd?: number | null) => {
    if (!pair) return []
    const name = /\bLP$/.test(pair) ? pair : `${pair} LP`
    return [usd != null && Number.isFinite(usd) && usd > 0 ? `${name} (${formatActionUsd(usd, { exact: true })})` : name]
  }
  const sends = (flow.sends?.some((figure) => figure.amount > 0) ?? false) || Boolean(flow.lpSent)
  const receives = [...lp(flow.lpReceived, flow.lpReceivedUsd), ...incoming]
  const usd = fees.reduce((sum, fee) => sum + fee.usd, 0) + (flow.feesUsd ?? 0)
  // A fee known only in dollars beside one known in tokens: the tokens alone would understate it.
  const tokens = flow.feesUsd ? "" : fees.map(feeFigure).join(" + ")
  return {
    ...(sends ? { walletSends: [...lp(flow.lpSent, flow.lpSentUsd), ...outgoing].join(" + ") } : {}),
    ...(receives.length > 0 ? { walletReceives: receives.join(" + ") } : {}),
    platformFeeUsd: usd,
    ...(tokens ? { platformFeeTokens: tokens } : {}),
    platformFeeLabel: feeText(tokens, feeUsdLabel(usd)),
  }
}
