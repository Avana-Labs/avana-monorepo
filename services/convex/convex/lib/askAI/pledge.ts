// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { withPlainAmounts } from "./amounts"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"
import { pairSymbols } from "./sandboxSnapshot"

/** "Can you pledge the LP that I have" opens the Pledge card on that LP. Which LP it means is read here, from the question and the wallet's unpledged LPs, so the card never depends on the model finding a market id. */
export type UnpledgedLp = { pair: string; venue: string; marketId: string; valueUsd: number; canBorrowIfPledgedUsd?: number; maxLtvPct?: number; riskPremiumBps?: number }

export type PledgeProposal = {
  proposed: true
  type: "action"
  product: "borrow"
  kind: "supply" | "borrow"
  marketId: string
  assetId?: string
  amount: string
  label: string
  confirm: "wallet"
}

export type PledgeAnswer =
  | { kind: "card"; proposal: PledgeProposal; lp: UnpledgedLp; others: number; pledged?: true }
  | { kind: "choose" }
  | { kind: "none" }

const POINTS_BACK = /\b(it|that|this|them|those|these|that one|this one)\b/i
const DESCRIBES = /\b(?:that|which) (?:i|we)(?:['\u2019]ve)?\b/gi
const SMALLEST = /\b(smallest|lowest|cheapest)\b/i
// "My safest LP" means the one the app trusts most: the highest Max LTV, then the lowest risk premium. Read before SMALLEST, so "lowest-risk" never means the smallest.
const SAFEST = /\b(safest|safer|safe|least risky|less risky|lowest[- ]risk|most secure)\b/i
const maxLtvOf = (row: UnpledgedLp) => row.maxLtvPct ?? (row.valueUsd > 0 ? ((row.canBorrowIfPledgedUsd ?? 0) / row.valueUsd) * 100 : 0)
const safestFirst = (a: UnpledgedLp, b: UnpledgedLp) =>
  maxLtvOf(b) - maxLtvOf(a) || (a.riskPremiumBps ?? Infinity) - (b.riskPremiumBps ?? Infinity) || b.valueUsd - a.valueUsd

const wrapped = (symbol: string) => (symbol === "eth" ? "weth" : symbol === "btc" ? "wbtc" : symbol)

function tokensIn(prompt: string): string[] {
  const words = prompt.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
  return [...new Set(words.filter(isToken).map(wrapped))]
}

const isToken = (word: string) => ASK_AI_PRICE_SYMBOLS.has(word) || word === "usds" || word === "susde"

export function borrowAsk(prompt: string): { assetId: string; amount: string } | null {
  const match = /\bborrow\s+\$?(\d[\d,]*(?:\.\d+)?)\s*(?:of\s+)?([a-z][a-z0-9.]{1,9})\b/i.exec(withPlainAmounts(prompt).text)
  if (!match) return null
  const assetId = match[2]!.toLowerCase()
  return isToken(assetId) ? { assetId, amount: match[1]!.replace(/,/g, "") } : null
}

/** Words that describe an LP rather than name its token ("my smallest LP", "the Uniswap v3 LP"). */
const LP_DESCRIBERS = new Set(
  "my the a an your this that its our one only other another whole entire new old wallet unpledged held pool pair liquidity uniswap aerodrome slipstream v2 v3 v4 biggest largest smallest safest cheapest lowest highest best first last".split(" "),
)

/** The tokens of an LP the question names. A pair written out ("BRETT / WETH") counts both sides, a token the app has no price for included: reading only WETH put the card on another WETH LP. */
function lpNamed(prompt: string): string[] {
  const part = lpPart(prompt)
  const written = /(?<![a-z0-9.])([a-z][a-z0-9.]{1,11})\s*\/\s*([a-z][a-z0-9.]{1,11})(?![a-z0-9.])/i.exec(part)
  if (written) return [...new Set([written[1]!, written[2]!].map((word) => wrapped(word.toLowerCase())))]
  // "my PEPE LP": a ticker the app has no price for still names the LP, so no other LP stands in for it.
  const ticker = /(?<![A-Za-z0-9.])([A-Z][A-Z0-9.]{1,11})\s+LPs?\b/i.exec(part)?.[1]
  const before = ticker && ticker === ticker.toUpperCase() ? ticker.toLowerCase() : undefined
  const unpriced = before && !LP_DESCRIBERS.has(before) && !isToken(before) ? [before] : []
  return [...new Set([...tokensIn(part), ...unpriced])]
}

function lpPart(prompt: string): string {
  const against = /\bagainst\b([\s\S]*)$/i.exec(prompt)
  if (against) return against[1]!
  const borrow = /\bborrow\b/i.exec(prompt)
  return borrow ? prompt.slice(0, borrow.index) : prompt
}

/** The LP's value as the Pledge form fills it: cut to whole cents, never rounded above the LP. */
const pledgeAmount = (usd: number) => (Math.floor(Math.round(usd * 1_000_000) / 10_000) / 100).toFixed(2)

export type PledgedLp = { pair: string; venue: string; marketId: string; valueUsd: number; availableUsd?: number }

function rowsNamed<T extends { pair: string; venue: string }>(rows: readonly T[], named: readonly string[], prompt: string): T[] {
  const version = /\bv([234])\b/i.exec(prompt)?.[1]
  const matches = rows.filter((row) => {
    const pair = pairSymbols(row.pair).map(wrapped)
    return named.every((symbol) => pair.includes(symbol))
  })
  if (!version) return matches
  const onVersion = matches.filter((row) => new RegExp(`\\bv${version}\\b`, "i").test(`${row.venue} ${row.pair}`))
  return onVersion.length ? onVersion : matches
}

/** "Pledge my LP and borrow …", "my unpledged LP", "the LP in my wallet": an LP still to pledge. */
const ASKS_UNPLEDGED = /\bpledg(?:e|es|ing)\b|\bunpledged\b|\bnot (?:yet )?pledged\b|\bin my wallet\b/i
/** "my pledged LP", "the LP I pledged", "my collateral": an LP already pledged. */
const ASKS_PLEDGED = /\bpledged\b|\bcollateral\b/i

/**
 * The pledged LP a borrow is meant for: the pair named ("against my USDC/USDT LP"), or with "pledged" and no pair the
 * only one pledged. Borrowing on the account that already holds it is one step; pledging a second LP of the same pair
 * to borrow would cost a pledge on top.
 */
function pledgedNamed(prompt: string, named: readonly string[], pledged: readonly PledgedLp[]): PledgedLp | undefined {
  const version = /\bv([234])\b/i.exec(prompt)?.[1]
  // A version written ("my Uniswap v2 LP") other than the one the pledged LP's venue names means another LP.
  const otherVersion = (row: PledgedLp) => {
    const own = /\bv([234])\b/i.exec(`${row.venue} ${row.pair}`)?.[1]
    return Boolean(version && own && own !== version)
  }
  const rows = pledged.filter((row) => row.valueUsd >= 0.01 && !otherVersion(row))
  if (named.length) return rowsNamed(rows, named, prompt).sort((a, b) => b.valueUsd - a.valueUsd)[0]
  return ASKS_PLEDGED.test(prompt) && rows.length === 1 ? rows[0] : undefined
}

function pledgedBorrowCard(onPledged: PledgedLp, borrow: { assetId: string; amount: string }, others: number): PledgeAnswer {
  return {
    kind: "card",
    lp: { pair: onPledged.pair, venue: onPledged.venue, marketId: onPledged.marketId, valueUsd: onPledged.valueUsd },
    others,
    pledged: true,
    proposal: {
      proposed: true,
      type: "action",
      product: "borrow",
      kind: "borrow",
      marketId: onPledged.marketId,
      assetId: borrow.assetId,
      amount: borrow.amount,
      label: onPledged.pair,
      confirm: "wallet",
    },
  }
}

export function pledgeAnswer(prompt: string, lps: readonly UnpledgedLp[], pledged: readonly PledgedLp[] = []): PledgeAnswer {
  const held = lps.filter((row) => row.valueUsd >= 0.01).sort((a, b) => b.valueUsd - a.valueUsd)
  const named = lpNamed(prompt)
  const borrow = borrowAsk(prompt)
  // A borrow against an LP that is already pledged goes on that account first, unless the question asks to pledge one.
  const onPledged = borrow && !ASKS_UNPLEDGED.test(prompt) ? pledgedNamed(prompt, named, pledged) : undefined
  if (onPledged && borrow) return pledgedBorrowCard(onPledged, borrow, held.length)
  const matches = rowsNamed(held, named, prompt)
  if (!matches.length) {
    // "Pledge my EURC / USDC LP and borrow 100 GHO" with that LP already pledged: the Borrow card on its account. Only for a named LP, so an unnamed one never lands on whichever account comes first.
    const alreadyPledged = named.length && borrow ? rowsNamed(pledged, named, prompt).sort((a, b) => b.valueUsd - a.valueUsd)[0] : undefined
    if (alreadyPledged && borrow) return pledgedBorrowCard(alreadyPledged, borrow, held.length)
    return { kind: "none" }
  }
  if (matches.length > 1 && !named.length && POINTS_BACK.test(prompt.replace(DESCRIBES, " "))) return { kind: "choose" }
  const lp = SAFEST.test(prompt) ? [...matches].sort(safestFirst)[0]! : SMALLEST.test(prompt) ? matches[matches.length - 1]! : matches[0]!
  return {
    kind: "card",
    lp,
    others: held.length - 1,
    proposal: {
      proposed: true,
      type: "action",
      product: "borrow",
      marketId: lp.marketId,
      ...(borrow ? { kind: "borrow" as const, assetId: borrow.assetId, amount: borrow.amount } : { kind: "supply" as const, amount: pledgeAmount(lp.valueUsd) }),
      label: lp.pair,
      confirm: "wallet",
    },
  }
}

export type LoopMarketRow = { pair: string; marketId: string; held?: boolean }

export type LoopProposal = {
  proposed: true
  type: "action"
  product: "loop"
  kind: "loop"
  marketId: string
  leverage?: string
  amount?: string
  label: string
  confirm: "wallet"
}

const JOINED_PAIR = /([a-z][a-z0-9.]{1,9})\s*(?:\/|-|\band\b)\s*([a-z][a-z0-9.]{1,9})/gi
const DOLLAR_TOKENS = new Set(["usdc", "usdt", "gho", "dai", "usds", "usd"])

const withoutMultiples = (text: string) => text.replace(/\b(?:at\s+|to\s+)?\d+(?:\.\d+)?\s*x\b/gi, " ").replace(/ {2,}/g, " ")

export function loopAmountUnread(request: string): { amount?: string; symbol?: string } | null {
  if (loopAmountUsd(request)) return null
  const { text, unclear } = withPlainAmounts(request)
  if (unclear) return {}
  const rest = withoutMultiples(text)
  const token = /(?<![\p{L}\d.])(\d+(?:\.\d+)?)\s*([a-z][a-z0-9.]{1,9})\b/iu.exec(rest)
  if (token && isToken(token[2]!.toLowerCase())) return { amount: token[1]!, symbol: token[2]!.toLowerCase() }
  return /(?<![\p{L}\d.])\d/u.test(rest) || /\b(?:half|all|max|everything)\b/i.test(rest) ? {} : null
}

export function loopAmountUsd(request: string): string | undefined {
  const prompt = withoutMultiples(withPlainAmounts(request).text)
  const match =
    /\bloop\s+(\$)?(\d[\d,]*(?:\.\d+)?)(k)?\s*([a-z][a-z0-9.]{1,9})?/i.exec(prompt) ??
    /\b(?:with|using|of|for|add|put(?:ting)?(?: in)?)\s+(?:another\s+)?(\$)?(\d[\d,]*(?:\.\d+)?)(k)?\s*([a-z][a-z0-9.]{1,9})?/i.exec(prompt)
  if (!match) {
    const dollars = [...prompt.matchAll(/(?<![a-z\d.])(\d[\d,]*(?:\.\d+)?)\s*([a-z]{3,6})(?![a-z])/gi)].filter((found) => DOLLAR_TOKENS.has(found[2]!.toLowerCase()))
    return dollars.length === 1 && /[^\x00-\x7f]|(?<![a-z])(?:mit|met|de|dengan|ile|em)(?![a-z])/i.test(prompt) ? String(Number(dollars[0]![1]!.replace(/,/g, ""))) : undefined
  }
  const [, dollar, figure, thousand, token] = match
  if (!dollar && !(token && DOLLAR_TOKENS.has(token.toLowerCase()))) return undefined
  if (token && /^x\b/i.test(token)) return undefined
  const value = Number(figure!.replace(/,/g, "")) * (thousand ? 1_000 : 1)
  return Number.isFinite(value) && value > 0 ? String(value) : undefined
}

export function loopProposal(prompt: string, markets: readonly LoopMarketRow[]): { proposal: LoopProposal; pair: string } | null {
  const words = prompt.toLowerCase().replace(/([a-z0-9.])([^\x00-\x7f])|([^\x00-\x7f])([a-z0-9])/g, "$1$3 $2$4").split(/\s+/).map((word) => word.replace(/[^a-z0-9.]|\.$/g, ""))
  const spaced = words
    .flatMap((word, index) => (isToken(word) && isToken(words[index + 1] ?? "") ? [[word, words[index + 1]!]] : []))
    .find((pair) => markets.some((row) => pair.map(wrapped).every((symbol) => pairSymbols(row.pair).map(wrapped).includes(symbol)) && wrapped(pair[0]!) !== wrapped(pair[1]!)))
  const joined = [...prompt.matchAll(JOINED_PAIR)].map((match) => [match[1]!, match[2]!].map((word) => word.toLowerCase())).find((pair) => pair.every(isToken)) ?? spaced
  const pairText = /\bloop\s+(?:on\s+|in\s+)?(?:my\s+)?(.{1,40}?)(?=\s+(?:at|using|with|for|of|x)\b|\s+\d|$)/i.exec(prompt)?.[1] ?? ""
  const named = joined ? [...new Set(joined.map(wrapped))] : tokensIn(pairText)
  if (named.length < 2) {
    const held = markets.filter((row) => row.held && tokensIn(prompt.replace(/\$?\d[\d,.]*\s*[a-z]{2,10}\b/i, "")).some((symbol) => pairSymbols(row.pair).map(wrapped).includes(symbol)))
    return /\b(?:add|put)\b/i.test(prompt) && held.length === 1 ? { pair: held[0]!.pair, proposal: loopCard(held[0]!, prompt) } : null
  }
  const matches = markets.filter((row) => {
    const pair = pairSymbols(row.pair).map(wrapped)
    return pair.length === named.length && named.every((symbol) => pair.includes(symbol))
  })
  const inOrder = (row: LoopMarketRow) => (pairSymbols(row.pair).map(wrapped)[0] === named[0] ? 1 : 0)
  const market = [...matches].sort((a, b) => inOrder(b) - inOrder(a) || Number(Boolean(b.held)) - Number(Boolean(a.held)))[0]
  if (!market) return null
  return { pair: market.pair, proposal: loopCard(market, prompt) }
}

function loopCard(market: LoopMarketRow, prompt: string): LoopProposal {
  const leverage = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:x\b|×|倍|배)/i.exec(withPlainAmounts(prompt).text)?.[1]
  const amount = loopAmountUsd(prompt)
  return {
    proposed: true,
    type: "action",
    product: "loop",
    kind: "loop",
    marketId: market.marketId,
    ...(leverage ? { leverage } : {}),
    ...(amount ? { amount } : {}),
    label: market.pair,
    confirm: "wallet",
  }
}
