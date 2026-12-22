// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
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
  /** The LP is clear: its card. `others`: how many more the wallet could pledge. */
  | { kind: "card"; proposal: PledgeProposal; lp: UnpledgedLp; others: number }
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
  const match = /\bborrow\s+\$?(\d[\d,]*(?:\.\d+)?)\s*(?:of\s+)?([a-z][a-z0-9.]{1,9})\b/i.exec(prompt)
  if (!match) return null
  const assetId = match[2]!.toLowerCase()
  return isToken(assetId) ? { assetId, amount: match[1]!.replace(/,/g, "") } : null
}

/**
 * The part of a request that names the LP. In "borrow 100 GHO against my USDC/DAI LP" the LP comes after "against";
 * in "pledge my USDC/DAI LP and borrow 100 GHO", before the borrow. Read whole, GHO counted as a third pair token, no
 * LP matched, and the card opened on a market the model guessed (weETH/ETH, Fable round 3).
 */
function lpPart(prompt: string): string {
  const against = /\bagainst\b([\s\S]*)$/i.exec(prompt)
  if (against) return against[1]!
  const borrow = /\bborrow\b/i.exec(prompt)
  return borrow ? prompt.slice(0, borrow.index) : prompt
}

/** The LP's value as the Pledge form fills it: cut to whole cents, never rounded above the LP. */
const pledgeAmount = (usd: number) => (Math.floor(Math.round(usd * 1_000_000) / 10_000) / 100).toFixed(2)

export function pledgeAnswer(prompt: string, lps: readonly UnpledgedLp[]): PledgeAnswer {
  const held = lps.filter((row) => row.valueUsd >= 0.01).sort((a, b) => b.valueUsd - a.valueUsd)
  if (!held.length) return { kind: "none" }
  const named = tokensIn(lpPart(prompt))
  const borrow = borrowAsk(prompt)
  const version = /\bv([234])\b/i.exec(prompt)?.[1]
  let matches = held.filter((row) => {
    const pair = pairSymbols(row.pair).map(wrapped)
    return named.every((symbol) => pair.includes(symbol))
  })
  if (version) {
    const onVersion = matches.filter((row) => new RegExp(`\\bv${version}\\b`, "i").test(`${row.venue} ${row.pair}`))
    if (onVersion.length) matches = onVersion
  }
  if (!matches.length) return { kind: "none" }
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
