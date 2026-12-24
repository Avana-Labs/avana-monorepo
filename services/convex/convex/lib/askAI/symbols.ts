// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/** The token symbols Ask AI knows (lower-case): prices it can read and tokens a swap proposal may name. */
export const ASK_AI_PRICE_SYMBOLS = new Set([
  "aave",
  "aero",
  "arb",
  "bal",
  "btc",
  "cbbtc",
  "cbeth",
  "crv",
  "crvusd",
  "dai",
  "eth",
  "eurc",
  "frxusd",
  "gho",
  "gno",
  "ldo",
  "link",
  "op",
  "reth",
  "rlusd",
  "steth",
  "uni",
  "usdc",
  "usde",
  "usdg",
  "usdt",
  "wbtc",
  "weeth",
  "weth",
  "wsteth",
])

const TICKER = `(?:${[...ASK_AI_PRICE_SYMBOLS].join("|")})`
const NOT_THE_PROTOCOL = String.raw`(?!\s*(?:v\d|['’]s|markets?|hubs?|rates?|protocol|positions?|loans?|debt|deposits?|account)(?![a-z]))`
/** The AAVE token as a request writes it: in a pair, after an amount, or as what a swap or a deposit moves. */
const AAVE_TOKEN: readonly RegExp[] = [
  new RegExp(String.raw`(?<![a-z])aave\s*[/-]\s*${TICKER}(?![a-z])|(?<![a-z])${TICKER}\s*[/-]\s*aave(?![a-z])`, "gi"),
  new RegExp(String.raw`(?<![a-z])aave\s+${TICKER}\s+(?:loops?|lps?)(?![a-z])`, "gi"),
  new RegExp(String.raw`(?<![a-z\d.,])\$?\d[\d.,]*\s?k?\s*(?:(?:of|de)\s+)?aave(?![a-z])${NOT_THE_PROTOCOL}`, "gi"),
]
const SWAP_REQUEST = /^\s*(?:please\s+)?(?:swap|trade|convert|exchange|sell|buy)\s/i
const SWAP_SIDE = new RegExp(String.raw`(?<=(?:^|\s)(?:to|for|into|with|using|my|some|all|swap|sell|buy|convert|exchange|trade)\s+)aave(?![a-z])${NOT_THE_PROTOCOL}`, "gi")
const FOREIGN_SWAP = /intercambi|cambia|troca|troqu|échang|echang|converti|convertis|tausch|wechsl|ruil|wissel|takas|değiştir|tukar|обмен|поменя|بدل|بدّل|स्वैप|बदल|兑换|兌換|换成|換成|スワップ|交換|스왑|교환|바꿔/iu

/**
 * Whether a message speaks of Aave, the protocol. "Close my AAVE / GHO loop", "swap 100 USDC to AAVE" and "deposit 2
 * AAVE" name the token: they got the protocol's answer and no card (24 Dec).
 */
export function namesAaveProtocol(text: string): boolean {
  let left = AAVE_TOKEN.reduce((rest, token) => rest.replace(token, " "), text)
  if (SWAP_REQUEST.test(text)) left = left.replace(SWAP_SIDE, " ")
  // Elsewhere the ticker's capitals tell it: "Convertis 100 USDC en AAVE", not "sur Aave".
  if (FOREIGN_SWAP.test(text)) left = left.replace(/(?<![A-Za-z])AAVE(?![A-Za-z])/g, " ")
  return /(?<![a-z])aave(?![a-z])/i.test(left)
}
