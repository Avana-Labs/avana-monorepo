// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { withPlainAmounts } from "./amounts"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"
import { pairSymbols } from "./sandboxSnapshot"

/**
 * "Can you pledge the LP that I have" opens the Pledge card on that LP. Which LP it means is read here, from the
 * question and the wallet's unpledged LPs, so the card never depends on the model finding a market id.
 */
export type UnpledgedLp = { pair: string; venue: string; marketId: string; valueUsd: number; canBorrowIfPledgedUsd?: number }

export type PledgeProposal = {
  proposed: true
  type: "action"
  product: "borrow"
  /** "supply" pledges the LP; "borrow" pledges it and borrows `amount` of `assetId` on the same card. */
  kind: "supply" | "borrow"
  marketId: string
  /** The token to borrow, a lowercase symbol; only with kind "borrow". */
  assetId?: string
  amount: string
  /** The LP's name, for the card's button. */
  label: string
  confirm: "wallet"
}

export type PledgeAnswer =
  /** The LP is clear: its card. `others`: how many more the wallet could pledge. `pledged`: the LP is already pledged. */
  | { kind: "card"; proposal: PledgeProposal; lp: UnpledgedLp; others: number; pledged?: true }
  /** The question points at one of several LPs without naming it ("pledge it"): the chat so far says which. */
  | { kind: "choose" }
  /** It names a pair the wallet does not hold unpledged, or the wallet holds none. */
  | { kind: "none" }

const POINTS_BACK = /\b(it|that|this|them|those|these|that one|this one)\b/i
/** "the LP that I have", "that position I hold" describe an LP; they do not point back at the chat. */
const DESCRIBES = /\b(?:that|which) (?:i|we)(?:['\u2019]ve)?\b/gi
const SMALLEST = /\b(smallest|lowest|cheapest)\b/i

const wrapped = (symbol: string) => (symbol === "eth" ? "weth" : symbol === "btc" ? "wbtc" : symbol)

/** The tokens a question names, wrapped ones read as their plain form ("ETH" is WETH in a pool). */
function tokensIn(prompt: string): string[] {
  const words = prompt.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
  return [...new Set(words.filter(isToken).map(wrapped))]
}

const isToken = (word: string) => ASK_AI_PRICE_SYMBOLS.has(word) || word === "usds" || word === "susde"

/** "Borrow 100 GHO against my USDC/DAI LP", "pledge my LP and borrow $50 of usdc": the token and amount to borrow. */
export function borrowAsk(prompt: string): { assetId: string; amount: string } | null {
  const match = /\bborrow\s+\$?(\d[\d,]*(?:\.\d+)?)\s*(?:of\s+)?([a-z][a-z0-9.]{1,9})\b/i.exec(withPlainAmounts(prompt).text)
  if (!match) return null
  const assetId = match[2]!.toLowerCase()
  return isToken(assetId) ? { assetId, amount: match[1]!.replace(/,/g, "") } : null
}

/**
 * The part of a request that names the LP. In "borrow 100 GHO against my USDC/DAI LP" the LP comes after "against";
 * in "pledge my USDC/DAI LP and borrow 100 GHO", before the borrow. Read whole, GHO counted as a third pair token, no
 * LP matched, and the card opened on a market the model guessed (weETH/ETH, QA).
 */
function lpPart(prompt: string): string {
  const against = /\bagainst\b([\s\S]*)$/i.exec(prompt)
  if (against) return against[1]!
  const borrow = /\bborrow\b/i.exec(prompt)
  return borrow ? prompt.slice(0, borrow.index) : prompt
}

/** The LP's value as the Pledge form fills it: cut to whole cents, never rounded above the LP. */
const pledgeAmount = (usd: number) => (Math.floor(Math.round(usd * 1_000_000) / 10_000) / 100).toFixed(2)

/** An LP already pledged in a Borrow account: a borrow against it opens on that account's market. */
export type PledgedLp = { pair: string; venue: string; marketId: string; valueUsd: number; availableUsd?: number }

/** The rows whose pair holds every token the question names (and its Uniswap version, when it names one). */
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

export function pledgeAnswer(prompt: string, lps: readonly UnpledgedLp[], pledged: readonly PledgedLp[] = []): PledgeAnswer {
  const held = lps.filter((row) => row.valueUsd >= 0.01).sort((a, b) => b.valueUsd - a.valueUsd)
  const named = tokensIn(lpPart(prompt))
  const borrow = borrowAsk(prompt)
  const matches = rowsNamed(held, named, prompt)
  if (!matches.length) {
    // "Borrow 100 GHO against my EURC / USDC LP" with that LP already pledged: the Borrow card on its account. Only for
    // a named LP, so an unnamed one never lands on whichever account comes first.
    const onPledged = named.length && borrow ? rowsNamed(pledged, named, prompt).sort((a, b) => b.valueUsd - a.valueUsd)[0] : undefined
    if (onPledged && borrow)
      return {
        kind: "card",
        lp: { pair: onPledged.pair, venue: onPledged.venue, marketId: onPledged.marketId, valueUsd: onPledged.valueUsd },
        others: held.length,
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
    return { kind: "none" }
  }
  if (matches.length > 1 && !named.length && POINTS_BACK.test(prompt.replace(DESCRIBES, " "))) return { kind: "choose" }
  const lp = SMALLEST.test(prompt) ? matches[matches.length - 1]! : matches[0]!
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

/** A Loop market a Loop request can open on: one the wallet already loops, or one of the Sandbox's Loop markets. */
export type LoopMarketRow = { pair: string; marketId: string; held?: boolean }

export type LoopProposal = {
  proposed: true
  type: "action"
  product: "loop"
  kind: "loop"
  marketId: string
  leverage?: string
  /** The dollars the loop puts in (the Loop card's Collateral field, a dollar value), when the request gives them. */
  amount?: string
  label: string
  confirm: "wallet"
}

/** Two tokens joined by "/", "-" or "and": "ETH/USDT", "USDC / GHO", "usdc and usdt". */
const JOINED_PAIR = /([a-z][a-z0-9.]{1,9})\s*(?:\/|-|\band\b)\s*([a-z][a-z0-9.]{1,9})/gi
/** Dollar stablecoins: an amount in them is its dollar value. */
const DOLLAR_TOKENS = new Set(["usdc", "usdt", "gho", "dai", "usds", "usd"])

const withoutMultiples = (text: string) => text.replace(/\b(?:at\s+|to\s+)?\d+(?:\.\d+)?\s*x\b/gi, " ").replace(/ {2,}/g, " ")

/**
 * What a Loop request puts in that is not a dollar amount: "using 0.1 ETH" → { amount: "0.1", symbol: "eth" }, a figure
 * that reads two ways or stands alone → {}. Null when it names no amount: "Loop ETH/USDT at 3x" is about the multiple.
 */
export function loopAmountUnread(request: string): { amount?: string; symbol?: string } | null {
  if (loopAmountUsd(request)) return null
  const { text, unclear } = withPlainAmounts(request)
  if (unclear) return {}
  const rest = withoutMultiples(text)
  const token = /(?<![\p{L}\d.])(\d+(?:\.\d+)?)\s*([a-z][a-z0-9.]{1,9})\b/iu.exec(rest)
  if (token && isToken(token[2]!.toLowerCase())) return { amount: token[1]!, symbol: token[2]!.toLowerCase() }
  return /(?<![\p{L}\d.])\d/u.test(rest) || /\b(?:half|all|max|everything)\b/i.test(rest) ? {} : null
}

/**
 * The dollars a Loop request puts in: "Loop 500 USDC on …", "… with 1,000 USDC", "… using $2k". Only a dollar amount
 * (a $ figure or a dollar stablecoin), since the card's field is in dollars; "using 1 ETH" leaves it to the card.
 */
export function loopAmountUsd(request: string): string | undefined {
  // Without its multiples: "Loop 2x DAI/GHO using $500" read 2 as the amount, dropped the $500, and its yes added
  // 17,467 GHO of debt to the whole loop (24 Dec recheck).
  const prompt = withoutMultiples(withPlainAmounts(request).text)
  const match =
    /\bloop\s+(\$)?(\d[\d,]*(?:\.\d+)?)(k)?\s*([a-z][a-z0-9.]{1,9})?/i.exec(prompt) ??
    /\b(?:with|using|of|for|add|put(?:ting)?(?: in)?)\s+(?:another\s+)?(\$)?(\d[\d,]*(?:\.\d+)?)(k)?\s*([a-z][a-z0-9.]{1,9})?/i.exec(prompt)
  if (!match) {
    // "用 500 USDC", "mit 500 USDC", "500 USDC से": in another language, the one figure beside a dollar token.
    const dollars = [...prompt.matchAll(/(?<![a-z\d.])(\d[\d,]*(?:\.\d+)?)\s*([a-z]{3,6})(?![a-z])/gi)].filter((found) => DOLLAR_TOKENS.has(found[2]!.toLowerCase()))
    return dollars.length === 1 && /[^\x00-\x7f]|(?<![a-z])(?:mit|met|de|dengan|ile|em)(?![a-z])/i.test(prompt) ? String(Number(dollars[0]![1]!.replace(/,/g, ""))) : undefined
  }
  const [, dollar, figure, thousand, token] = match
  if (!dollar && !(token && DOLLAR_TOKENS.has(token.toLowerCase()))) return undefined
  if (token && /^x\b/i.test(token)) return undefined
  const value = Number(figure!.replace(/,/g, "")) * (thousand ? 1_000 : 1)
  return Number.isFinite(value) && value > 0 ? String(value) : undefined
}

/**
 * "Loop ETH / GHO at 2x using 1 ETH", "Loop 500 USDC on ETH/USDT at 2x": the Loop card on that pair's market, at its
 * multiple, with the dollars asked in its Collateral field. A loop the wallet already holds on that pair comes first.
 * Null when no market here has that pair, so the reply says so and no card is promised (22 Dec live Sandbox: the reply
 * spoke of a card and none showed).
 */
export function loopProposal(prompt: string, markets: readonly LoopMarketRow[]): { proposal: LoopProposal; pair: string } | null {
  // The pair is the two tokens joined together; the amount's token is not one of them ("500 USDC on ETH/USDT" read as
  // three tokens, matched no market, and the reply said it could not open the loop, QA).
  // "ETH USDT", with only a space, is the pair too, where a market has it ("There isn't a Loop market for ETH / USDT").
  const words = prompt.toLowerCase().replace(/([a-z0-9.])([^\x00-\x7f])|([^\x00-\x7f])([a-z0-9])/g, "$1$3 $2$4").split(/\s+/).map((word) => word.replace(/[^a-z0-9.]|\.$/g, ""))
  const spaced = words
    .flatMap((word, index) => (isToken(word) && isToken(words[index + 1] ?? "") ? [[word, words[index + 1]!]] : []))
    .find((pair) => markets.some((row) => pair.map(wrapped).every((symbol) => pairSymbols(row.pair).map(wrapped).includes(symbol)) && wrapped(pair[0]!) !== wrapped(pair[1]!)))
  const joined = [...prompt.matchAll(JOINED_PAIR)].map((match) => [match[1]!, match[2]!].map((word) => word.toLowerCase())).find((pair) => pair.every(isToken)) ?? spaced
  const pairText = /\bloop\s+(?:on\s+|in\s+)?(?:my\s+)?(.{1,40}?)(?=\s+(?:at|using|with|for|of|x)\b|\s+\d|$)/i.exec(prompt)?.[1] ?? ""
  const named = joined ? [...new Set(joined.map(wrapped))] : tokensIn(pairText)
  if (named.length < 2) {
    // "Add $500 to my ETH loop": the one loop they hold with that token.
    const held = markets.filter((row) => row.held && tokensIn(prompt.replace(/\$?\d[\d,.]*\s*[a-z]{2,10}\b/i, "")).some((symbol) => pairSymbols(row.pair).map(wrapped).includes(symbol)))
    return /\b(?:add|put)\b/i.test(prompt) && held.length === 1 ? { pair: held[0]!.pair, proposal: loopCard(held[0]!, prompt) } : null
  }
  const matches = markets.filter((row) => {
    const pair = pairSymbols(row.pair).map(wrapped)
    return pair.length === named.length && named.every((symbol) => pair.includes(symbol))
  })
  // The pair in the order asked ("ETH / GHO": ETH is the collateral), then a loop the wallet holds.
  const inOrder = (row: LoopMarketRow) => (pairSymbols(row.pair).map(wrapped)[0] === named[0] ? 1 : 0)
  const market = [...matches].sort((a, b) => inOrder(b) - inOrder(a) || Number(Boolean(b.held)) - Number(Boolean(a.held)))[0]
  if (!market) return null
  return { pair: market.pair, proposal: loopCard(market, prompt) }
}

/** The Loop card on a market, with the multiple and the dollars the request names. */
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
