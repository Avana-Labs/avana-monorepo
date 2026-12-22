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
  kind: "supply"
  marketId: string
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
  return [...new Set(words.filter((word) => ASK_AI_PRICE_SYMBOLS.has(word) || word === "usds" || word === "susde").map(wrapped))]
}

/** The LP's value as the Pledge form fills it: cut to whole cents, never rounded above the LP. */
const pledgeAmount = (usd: number) => (Math.floor(Math.round(usd * 1_000_000) / 10_000) / 100).toFixed(2)

export function pledgeAnswer(prompt: string, lps: readonly UnpledgedLp[]): PledgeAnswer {
  const held = lps.filter((row) => row.valueUsd >= 0.01).sort((a, b) => b.valueUsd - a.valueUsd)
  if (!held.length) return { kind: "none" }
  const named = tokensIn(prompt)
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
      kind: "supply",
      marketId: lp.marketId,
      amount: pledgeAmount(lp.valueUsd),
      label: lp.pair,
      confirm: "wallet",
    },
  }
}
