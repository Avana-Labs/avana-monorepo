import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionAmount, formatActionUsd } from "@/app/lib/action-system/formatters"
import { cutToSignificant, formatNumber } from "@/app/lib/currency/format"

export type TokenFigure = { symbol: string; amount: number; usd: number }

export type WalletFlow = {
  sends?: readonly TokenFigure[]
  receives?: readonly TokenFigure[]
  lpSent?: string | null
  lpReceived?: string | null
  lpSentUsd?: number | null
  lpReceivedUsd?: number | null
  fees?: readonly TokenFigure[]
  feesUsd?: number
}

/** "999.00 DAI", "1.98 USDC", "0.000712 ETH": two decimals, as every token amount in the app reads (a Deposit fee of "54.6037 USDT" and a Swap of "2,497.1 USDT"); six for an amount under a hundredth, so dust still shows. */
export function tokenFigure(amount: number, symbol: string): string {
  // One token formatter for the whole app: formatActionAmount (two decimals in the viewer's digits, dust kept).
  return formatActionAmount(amount, symbol, 6)
}

export function smallTokenFigure(amount: number, symbol: string): string {
  const abs = Math.abs(amount)
  if (!(abs > 0 && abs < 1)) return tokenFigure(amount, symbol)
  // Never fewer than 2 decimals ("0.50 ETH", "0.002834 ETH").
  // Cut, not rounded: a figure received never reads more than arrived.
  const significant = cutToSignificant(abs, 4)
  const body = significant >= 0.01 && (String(significant).split(".")[1]?.length ?? 0) <= 2
    ? formatNumber(significant, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : formatNumber(significant, { maximumFractionDigits: 6 })
  return `${amount < 0 ? "-" : ""}${body} ${symbol}`
}

/** A cost in dollars to the cent; "<$0.01" for one under a cent, so a fee paid never reads as none. */
export function feeUsdLabel(usd: number): string {
  return usd > 0 && usd < 0.01 ? `<${formatActionUsd(0.01, { exact: true })}` : formatActionUsd(usd, { exact: true })
}

export function feeText(tokens: string | null | undefined, money: string): string {
  if (!tokens) return money
  const digits = (text: string) => Number(text.replace(/\D/g, ""))
  const single = !tokens.includes(" + ") && /\d[.,]\d{2}\s/.test(tokens) && /\d[.,]\d{2}(\D|$)/.test(money)
  return single && Math.abs(digits(tokens.split(/\s/)[0]!) - digits(money)) <= 1 ? tokens : `${tokens} (${money})`
}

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

/**
 * A fee in its token: a dollar token to the cent ("0.85 USDC", not "0.8514 USDC ($0.85)"), unless the cent misstates
 * what is charged (a discounted 0.098 GHO read "0.10 GHO"); any other as it reads.
 */
const feeInCents = (fee: TokenFigure) =>
  fee.amount >= 0.01 &&
  Math.abs(fee.amount - fee.usd) <= fee.usd * 0.02 &&
  Math.abs(Math.round(fee.amount * 100) / 100 - fee.amount) <= fee.amount * 0.005
const feeFigure = (fee: TokenFigure) => (feeInCents(fee) ? tokenFigure(fee.amount, fee.symbol) : smallTokenFigure(fee.amount, fee.symbol))

const roundTo = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places

/** A fee's amount as its figure reads (`feeFigure`): to the cent, or cut to four significant digits under one token. */
const feeShownAmount = (fee: TokenFigure) =>
  feeInCents(fee) || fee.amount >= 1 ? roundTo(fee.amount, 2) : roundTo(cutToSignificant(fee.amount, 4), 6)

/** The decimals a fee figure shows ("0.098 GHO" has 3), so the amount sent with it reads at the same precision. */
const shownDecimals = (figure: string) => figure.split(" ")[0]?.split(/[.,]/)[1]?.length ?? 0

const NOTHING = 1e-6

/** What arrives of each token once a fee in that token is taken, as the "You receive" row nets it. */
export function netReceived(receives: readonly TokenFigure[], fees: readonly TokenFigure[] = []): TokenFigure[] {
  const taken = bySymbol(fees).filter((fee) => fee.amount > 0)
  return bySymbol([...receives, ...taken.map((fee) => ({ ...fee, amount: -fee.amount, usd: -fee.usd }))]).filter(
    (figure) => Number.isFinite(figure.amount) && figure.amount > NOTHING,
  )
}

export function walletFlowUi(
  flow: WalletFlow,
): Pick<ActionPreviewUi, "walletSends" | "walletReceives" | "platformFeeLabel" | "platformFeeUsd" | "platformFeeTokens"> {
  const fees = bySymbol(flow.fees ?? []).filter((fee) => fee.amount > 0)
  const net = bySymbol([
    ...(flow.receives ?? []),
    ...[...(flow.sends ?? []), ...fees].map((out) => ({ ...out, amount: -out.amount, usd: -out.usd })),
  ])
  const incoming = net.filter((figure) => figure.amount > NOTHING).map((figure) => smallTokenFigure(figure.amount, figure.symbol))
  // A fee in a token the action does not otherwise send (a pledge's 8.08 USDC beside its LP) stays on the fee's own row: in "You send" too it made the line run long and said the fee twice.
  const sentSymbols = new Set((flow.sends ?? []).filter((figure) => figure.amount > 0).map((figure) => figure.symbol))
  // A fee shown past the cent: the amount sent with it, in the same token, at its precision (100.098 GHO, not 100.10).
  const feePlaces = new Map(fees.map((fee) => [fee.symbol, shownDecimals(feeFigure(fee))]))
  const sent = bySymbol(flow.sends ?? [])
  const received = new Set((flow.receives ?? []).filter((figure) => figure.amount > 0).map((figure) => figure.symbol))
  // An amount sent with its fee in the same token reads as the sum of the two as they read, so the three figures add up: 9,156.66 + 8.97 is "9,165.63", never the exact total's "9,165.64".
  const shownTotal = (figure: TokenFigure) => {
    const fee = fees.find((item) => item.symbol === figure.symbol)
    const amount = sent.find((item) => item.symbol === figure.symbol)?.amount ?? 0
    return fee && amount >= 1 && !received.has(figure.symbol) ? roundTo(amount, 2) + feeShownAmount(fee) : -figure.amount
  }
  const outgoing = net
    .filter((figure) => figure.amount < -NOTHING && sentSymbols.has(figure.symbol))
    .map((figure) => {
      const places = feePlaces.get(figure.symbol) ?? 0
      const total = shownTotal(figure)
      return places > 2 && total >= 1
        ? `${formatNumber(total, { minimumFractionDigits: 2, maximumFractionDigits: Math.min(places, 6) })} ${figure.symbol}`
        : smallTokenFigure(total, figure.symbol)
    })
  const lp = (pair: string | null | undefined, usd?: number | null) => {
    if (!pair) return []
    const name = /\bLP$/.test(pair) ? pair : `${pair} LP`
    return [usd != null && Number.isFinite(usd) && usd > 0 ? `${name} (${formatActionUsd(usd, { exact: true })})` : name]
  }
  const sends = (flow.sends?.some((figure) => figure.amount > 0) ?? false) || Boolean(flow.lpSent)
  const receives = [...lp(flow.lpReceived, flow.lpReceivedUsd), ...incoming]
  const usd = fees.reduce((sum, fee) => sum + fee.usd, 0) + (flow.feesUsd ?? 0)
  const tokens = flow.feesUsd ? "" : fees.map(feeFigure).join(" + ")
  return {
    ...(sends ? { walletSends: [...lp(flow.lpSent, flow.lpSentUsd), ...outgoing].join(" + ") } : {}),
    ...(receives.length > 0 ? { walletReceives: receives.join(" + ") } : {}),
    platformFeeUsd: usd,
    ...(tokens ? { platformFeeTokens: tokens } : {}),
    platformFeeLabel: feeText(tokens, feeUsdLabel(usd)),
  }
}
