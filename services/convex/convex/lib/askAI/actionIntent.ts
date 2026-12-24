// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { owedInToken, pairSymbols, snapshotPriceUsd, type SandboxSnapshot } from "./sandboxSnapshot"
import { withPlainAmounts } from "./amounts"
import { ASK_AI_PRICE_SYMBOLS, namesAaveProtocol } from "./symbols"
import { DEFAULT_FEE_RULES, LP_VALUE_ACTIONS, quoteFee, type FeeAction, type FeeRules } from "../fees"

/**
 * A request to act ("borrow 100 USDC", "repay all my GHO", "close my ETH / GHO loop", "start my Umbrella cooldown") is
 * read here, and the card it opens on is found in the positions the asker's tab sent (or the wallet's indexed chain
 * positions). The card then opens in one model call on a real market, instead of the model guessing a market id it was
 * never given. A request this cannot read, or a turn with no positions to look in, stays with the model.
 */

export type ActionAsk = (
  | { type: "swap"; from: string; to: string; amount?: string }
  | { type: "action"; product: "lend"; kind: "deposit" | "withdraw"; symbol?: string; amount?: string }
  | { type: "action"; product: "borrow"; kind: "borrow" | "repay" | "remove" | "claim"; symbol?: string; amount?: string; named: string[] }
  | { type: "action"; product: "loop"; kind: "loop" | "deleverage" | "close"; named: string[]; leverage?: string; adjust?: true }
  | { type: "action"; product: "umbrella"; kind: "stake" | "cooldown" | "unstake" | "claim"; symbol?: string; amount?: string }
) & {
  /** The choice the asker picked in their reply to "which one?" (one of the card's `choices`): it opens on that one. */
  pick?: string
  /** The LP they wrote as a pair ("against my BRETT/WETH"), in lower case: no other LP takes its place. */
  lp?: string[]
  /** A part of what the action uses ("half my debt" is 0.5, "all" is 1), filled from the wallet's own figures. */
  share?: number
}

/** Kinds that act on something the wallet already holds: the route also reads the portfolio when no card is found here. */
export const HELD_ACTION_KINDS = new Set(["withdraw", "repay", "remove", "claim", "deleverage", "close", "cooldown", "unstake"])

/** Common misspellings of the words Ask AI routes on, fixed before routing only (the model still sees the original). */
const TYPOS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:borow|barrow|borrw|borrrow|brrow|burrow)\b/gi, "borrow"],
  [/\b(?:repy|repai|reapy|repya|rapay|repaye)\b/gi, "repay"],
  [/\b(?:witdraw|withdrw|withraw|wihdraw|widthdraw|withdrawl|withdaw|whithdraw)\b/gi, "withdraw"],
  [/\b(?:depost|deposti|desposit|deposite|depoist)\b/gi, "deposit"],
  [/\b(?:stkae|staek)\b/gi, "stake"],
  [/\b(?:unstkae|unstak|unsatke)\b/gi, "unstake"],
  [/\b(?:colateral|collatoral|collaterial|collatral|colatteral)\b/gi, "collateral"],
  [/\b(?:leverge|levrage|leveradge)\b/gi, "leverage"],
  [/\b(?:delever|deleverge|delevrage)\b/gi, "deleverage"],
  [/\b(?:protfolio|portofolio|portfollio|prtfolio|portfoilo|porfolio)\b/gi, "portfolio"],
  [/\b(?:balence|ballance|balanse)\b/gi, "balance"],
  [/\b(?:chrat|cahrt|chatr|chartt)\b/gi, "chart"],
  [/\b(?:pirce|prcie|proce|prise)\b/gi, "price"],
  [/\b(?:liquidaton|liquadation|liqudation)\b/gi, "liquidation"],
  [/\b(?:helth|healt)\b/gi, "health"],
  [/\b(?:swpa|sawp)\b/gi, "swap"],
  [/\b(?:umbrela|umbrellla|umbrells)\b/gi, "umbrella"],
  [/\b(?:cooldwon|coldown|cooldow)\b/gi, "cooldown"],
  [/\b(?:etherum|etherium|ethreum)\b/gi, "ethereum"],
  [/\b(?:bitcon|bitocin|bitcoins)\b/gi, "bitcoin"],
  [/\b(?:nwes|newz)\b/gi, "news"],
]

export function normalizeAskAIPrompt(prompt: string): string {
  return TYPOS.reduce((text, [pattern, word]) => text.replace(pattern, word), prompt)
}

/** "now", "ok", "please", "can you", "I want to", "let's": the words people open a request with, stripped. */
const OPENING =
  /^(?:(?:please|pls|plz|hey|hi|ok(?:ay)?|k|now|so|and|then|yes|yeah|yep|alright|right|cool|great|avana)[,!.]?\s+)*(?:(?:can|could|would|will) you(?: please)?\s+|i(?:['\u2019]d| would) like (?:you )?to\s+|i (?:want|need)(?: you)?(?: to)?\s+|i wanna\s+|let['\u2019]?s\s+|help me(?: to)?\s+|go ahead and\s+|time to\s+)?(?:please\s+|just\s+|also\s+)*/i
/** "How do I repay my debt": a question that asks to act on a held position, answered with its card. */
const HOW_DO_I = /^(?:how (?:do|can|would|should) i|show me how to)\s+/i

const AMOUNT = String.raw`(\$?\d[\d,]*(?:\.\d+)?k?|all|max|everything|half)`
const TOKEN = String.raw`([a-z][a-z0-9.]{1,9})`

const isToken = (word: string | undefined): word is string => Boolean(word) && (ASK_AI_PRICE_SYMBOLS.has(word!) || word === "usds" || word === "susde" || word === "stkgho")

/** A plain decimal for the card, or undefined for "all", "max" and the like (the card's own Max fills those). */
function plainAmount(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const text = raw.replace(/[$,]/g, "").toLowerCase()
  const thousand = text.endsWith("k")
  const value = Number(thousand ? text.slice(0, -1) : text)
  if (!Number.isFinite(value) || value <= 0) return undefined
  return String(thousand ? value * 1_000 : value)
}

/** The known tokens a text names, in order: "ETH / GHO" → ["eth", "gho"]; "stkGHO" reads as GHO. */
function tokensNamed(text: string): string[] {
  const words = text.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
  return [...new Set(words.map((word) => (word === "stkgho" ? "gho" : word)).filter(isToken))]
}

/** The first known token in a text, skipping "my", "the" and "of". */
function firstToken(text: string): string | undefined {
  return tokensNamed(text)[0]
}

/**
 * A question about what the wallet has or did ("How much GHO have I deposited in Earn, and what were my last 3
 * activities?", "what did I borrow", "is my loop safe", "should I repay"): answered from the positions, never with a
 * card. Its words read as a request elsewhere ("deposited" holds the Portuguese "deposite", "3" an amount), and it got a
 * "Deposit 3.00 GHO" card (QA, Sandbox). "How do I repay my debt" asks to act and keeps its card (HOW_DO_I).
 */
const QUESTION_OPENING =
  /^(?:how (?:much|many|long|often|far|big|high|low)|what|what['\u2019]s|whats|which|when|where|why|who|whose|did|do i|do we|does|have i|have we|has|had|was|were|is|are|am i|should|shall|tell me|explain|any)\b/i
/** The same opening in the app's other languages: "¿Cuánto…", "Combien…", "Wie viel…", "Сколько…", "Berapa…". */
const FOREIGN_QUESTION_OPENING =
  /^(?:¿|cu[aá]nt[oa]s?\b|qu[eé]\b|cu[aá]l(?:es)?\b|combien\b|quel(?:le)?s?\b|est-ce que\b|wie viel\b|wieviel\b|was\b|welche[nmrs]?\b|hoeveel\b|wat\b|welke\b|quant[oa]s?\b|o que\b|qual\b|сколько\b|что\b|какой\b|ne kadar\b|hangi\b|berapa\b|apa\b|كم\b|ما\b|कितना\b|क्या\b|多少|什么|何|どれ|얼마|무엇)/iu
/** "Est-ce que tu peux emprunter 250 USDC pour moi ?", "¿Puedes depositar…?", "Kannst du…": asks for the act itself. */
const FOREIGN_CAN_YOU =
  /^\s*[¿]?\s*(?:est-ce que (?:tu peux|vous pouvez)|(?:tu peux|vous pouvez|peux-tu|pouvez-vous|pourrais-tu|pourriez-vous)|(?:me )?(?:puedes|puede|podr[ií]as|podr[ií]a)|(?:voc[eê] )?(?:pode|poderia)|kannst du|k[oö]nnen sie|k[oö]nntest du|kun je|kunt u|zou je|ты можешь|можешь|можете|bisakah (?:kamu|anda)|bisa (?:kamu|anda)|هل يمكنك|هل تستطيع|你能不能|你能|你可以|能不能|能帮我|可以帮我|请帮我)(?![\p{Script=Latin}\p{Script=Cyrillic}])\s*/iu

/**
 * English words that hold another language's verb ("deposited" holds the Portuguese "deposite", "retired" the French
 * "retire", "staking" the Dutch "staking", "converting" the Spanish "converti", "distort" the Dutch "stort"): taken out
 * before the other languages' verbs are looked for.
 */
const ENGLISH_LOOKALIKES =
  /\b(?:deposit(?:ed|ing|s|or|ors)?|retir(?:ed|es|ing|ement)|(?<!\b(?:haz|haga|hacer|faça|faz|fazer|fais|faire du) )staking|staked|convert(?:ed|ing|ible|s)|distort\w*)\b/gi

/** "…, no wait, I said repay 100 GHO": what comes after the last of these replaces what came before. */
const CORRECTION =
  /(?:^|[\s,.;!\u2013\u2014-])(?:(?:oh |ah )?no[,.!]?\s+(?:wait|sorry)|(?:oh |ah )?wait[,.!]?\s+no|scratch that|(?:sorry[,.]?\s+|no[,.]?\s+)?i (?:said|meant|mean)|correction)(?![\p{L}'\u2019])[\s,.:;!\u2013\u2014-]*(?:(?:i (?:said|meant|mean)|make (?:it|that)|sorry|actually)(?![\p{L}'\u2019])[\s,.:;!-]*)*/giu

/** The request as its writer last put it, and what they took back. Null when nothing was corrected. */
export function correctedRequest(prompt: string): { before: string; after: string } | null {
  const last = [...prompt.matchAll(CORRECTION)].at(-1)
  if (!last) return null
  const before = prompt.slice(0, last.index).trim()
  const after = prompt.slice(last.index + last[0].length).trim()
  return after ? { before, after } : null
}

/** A part of a balance or a debt, as a request writes it after its verb. */
const SHARE_WORDS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:three[- ]quarters|3\/4)\b/i, 0.75],
  [/^(?:two[- ]thirds|2\/3)\b/i, 2 / 3],
  [/^(?:a |one )?(?:quarter|fourth)\b|^1\/4\b/i, 0.25],
  [/^(?:a |one )?third\b|^1\/3\b/i, 1 / 3],
  [/^(?:a |one )?half\b|^1\/2\b/i, 0.5],
  [/^(?:all|max|everything)\b/i, 1],
]
const SHARE_AT = /(?<![\p{L}\d.])(?:(?:three[- ]quarters|two[- ]thirds|(?:a |one )?(?:quarter|fourth|third|half)|all|max|everything)(?!\p{L})|[123]\/[234](?!\d)|\d+(?:\.\d+)?\s*(?:%|percent\b|per cent\b))/iu
const SHARE_AFTER_VERB = new RegExp(String.raw`^((?:repay|pay (?:back|off|down)|clear|settle|swap|trade|convert|exchange|sell|deposit|supply|lend(?: out)?|put|add|park|withdraw|take out|pull out|stake|unstake)\s+)(${SHARE_AT.source})`, "iu")

/** The first part a text names, 0 to 1 ("half", "a third of it", "25%"), or null. */
export function shareNamed(text: string): number | null {
  const words = SHARE_AT.exec(text)?.[0]
  if (!words) return null
  const percent = /^(\d+(?:\.\d+)?)\s*(?:%|per)/i.exec(words)
  const share = percent ? Number(percent[1]) / 100 : SHARE_WORDS.find(([pattern]) => pattern.test(words))?.[1]
  return share && share > 0 && share <= 1 ? share : null
}

/** The LP a request writes as a pair: "BRETT/WETH", "cbBTC / WETH". Its tokens need not be ones the prices know. */
export function pairWritten(text: string): string[] | undefined {
  const found = /(?<![\p{L}\d./])([a-z][a-z0-9.]{1,11})\s?\/\s?([a-z][a-z0-9.]{1,11})(?![\p{Script=Latin}\d/])/iu.exec(text)
  if (!found) return undefined
  const pair = [found[1]!, found[2]!].map((symbol) => symbol.toLowerCase().replace(/\.$/, ""))
  return pair.some((symbol) => isToken(symbol)) ? pair : undefined
}

const takesAmount = (ask: ActionAsk) =>
  ask.type === "swap" || ask.product === "lend" || (ask.product === "borrow" && ask.kind === "repay") || (ask.product === "umbrella" && (ask.kind === "stake" || ask.kind === "unstake"))

export function actionAskFromPrompt(prompt: string): ActionAsk | null {
  const corrected = correctedRequest(prompt)
  if (corrected) {
    const ask = actionAskFromPrompt(corrected.after)
    const before = corrected.before ? actionAskFromPrompt(corrected.before) : null
    if (!ask) {
      // "Borrow 100 GHO, no wait, 50": the same request with the new figure. Anything else is not guessed at.
      const figure = new RegExp(`^${AMOUNT}(?:\\s+${TOKEN})?[.!]*$`, "i").exec(withPlainAmounts(corrected.after).text)
      const amount = plainAmount(figure?.[1])
      if (!before || !amount || withPlainAmounts(corrected.after).unclear || (figure?.[2] && !isToken(figure[2].toLowerCase()))) return null
      const { share: _share, ...rest } = before
      const symbol = figure?.[2]?.toLowerCase()
      if (rest.type === "swap") return symbol && symbol !== rest.from ? null : { ...rest, amount }
      if (rest.product === "loop" || rest.kind === "remove" || rest.kind === "claim" || rest.kind === "cooldown") return null
      return { ...rest, amount, ...(symbol ? { symbol } : {}) } as ActionAsk
    }
    // The LP named before the correction is still the one they mean, for a loan on the same account.
    const lp = pairWritten(corrected.before)
    return ask.type === "action" && ask.product === "borrow" && !ask.lp && lp ? { ...ask, lp } : ask
  }
  const opening = prompt.trim().replace(OPENING, "")
  const part = SHARE_AFTER_VERB.exec(opening)
  const share = part ? shareNamed(part[2]!) : null
  // Read as "half", which every request pattern knows; the part itself is kept beside it.
  const ask = readActionAsk(share && share < 1 ? opening.replace(SHARE_AFTER_VERB, "$1half") : prompt)
  if (!ask) return null
  const lp = ask.type === "action" && ask.product === "borrow" ? pairWritten(prompt) : undefined
  return {
    ...ask,
    ...(share && takesAmount(ask) && !("amount" in ask && ask.amount) ? { share } : {}),
    ...(lp ? { lp } : {}),
  }
}

const REFERS = String.raw`(?:it|that|this|them|those|that amount|the same(?: amount)?)`
/**
 * "Ok do it, deposit half of that": a request on something said before. The amount and token are the last ones the chat
 * named (`earlier`, newest first); a deposit with nothing to go on opens an empty card that asks.
 */
export function referredAsk(message: string, earlier: readonly string[]): ActionAsk | null {
  const text = message
    .trim()
    .replace(OPENING, "")
    .replace(/^(?:yes|yeah|ok(?:ay)?|sure|do it|go ahead)[\s,.!:;-]+/i, "")
    .replace(OPENING, "")
    .replace(/[\s.!]+$/, "")
  const found = new RegExp(
    String.raw`^(deposit|supply|lend|repay|withdraw|stake|unstake|borrow)\s+(?:(${SHARE_AT.source})(?:\s+of)?\s+)?${REFERS}(?:\s+(?:in(?:to)?|to|on|from)\s+(?:my\s+)?(?:avana\s+)?(?:earn|lend|umbrella|borrow)(?:\s+(?:for me|please|now))?|\s+(?:for me|please|now))?$`,
    "iu",
  ).exec(text)
  if (!found) return null
  const share = found[2] ? shareNamed(found[2]) : 1
  const verb = found[1]!.toLowerCase()
  if (!share) return null
  for (const said of earlier) {
    const { text: figures, unclear } = withPlainAmounts(said)
    if (unclear) continue
    const amounts = [...figures.matchAll(/(?<![\p{L}\d.,])\$?(\d[\d,]*(?:\.\d+)?k?)\s*([a-z][a-z0-9.]{1,9})\b/giu)]
      .map((hit) => ({ amount: plainAmount(hit[1]), symbol: hit[2]!.toLowerCase().replace(/\.$/, "") }))
      .filter((hit): hit is { amount: string; symbol: string } => Boolean(hit.amount) && isToken(hit.symbol))
    const different = new Map(amounts.map((hit) => [`${hit.amount} ${hit.symbol}`, hit]))
    if (different.size > 1) break
    const only = [...different.values()][0]
    if (only) return actionAskFromPrompt(`${verb} ${decimals(Number(only.amount) * share)} ${only.symbol}`)
  }
  return verb === "deposit" || verb === "supply" || verb === "lend" ? { type: "action", product: "lend", kind: "deposit" } : null
}

/** An ask in the words the router reads, so a turn that found it from the chat takes the same route as one that says it. */
export function askInWords(ask: ActionAsk): string {
  const amount = "amount" in ask && ask.amount ? `${ask.amount} ` : ""
  if (ask.type === "swap") return `swap ${amount}${ask.from} to ${ask.to}`
  const token = "symbol" in ask && ask.symbol ? ask.symbol : "usdc"
  return `${ask.kind} ${amount}${token}${ask.product === "umbrella" ? " in umbrella" : ""}`
}

/** A card's amount: at most six decimals, rounded down, never in exponent form. */
function decimals(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return ""
  const text = (Math.floor(value * 1e6 + 1e-6) / 1e6).toFixed(6).replace(/\.?0+$/, "")
  return text === "0" ? "" : text
}

function readActionAsk(prompt: string): ActionAsk | null {
  const { text: figures, unclear } = withPlainAmounts(prompt.trim())
  const raw = normalizeAskAIPrompt(figures).replace(/[?!.]+$/, "")
  if (namesAaveProtocol(raw)) return null
  const asked = raw.replace(FOREIGN_CAN_YOU, "").replace(/\s*[?？؟]\s*$/, "")
  if (asked !== raw && asked) return readActionAsk(asked)
  const howTo = HOW_DO_I.test(raw)
  const text = raw.replace(HOW_DO_I, "").replace(OPENING, "").toLowerCase().trim()
  if (!text) return null
  if (!howTo && (QUESTION_OPENING.test(text) || FOREIGN_QUESTION_OPENING.test(text))) return null

  // Swaps: "swap 1 ETH to USDC", "convert my USDC into GHO", "sell 0.5 eth for usdc", "buy ETH with USDC".
  const swap = new RegExp(`^(?:swap|trade|convert|exchange)\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?(?:my\\s+)?${TOKEN}\\s+(?:to|for|into|->|→)\\s+${TOKEN}\\b`, "i").exec(text)
  if (swap && !howTo && isToken(swap[2]) && isToken(swap[3]))
    return { type: "swap", from: swap[2]!, to: swap[3]!, ...(plainAmount(swap[1]) ? { amount: plainAmount(swap[1])! } : {}) }
  const sell = new RegExp(`^sell\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?(?:my\\s+)?${TOKEN}\\s+(?:for|to|into)\\s+${TOKEN}\\b`, "i").exec(text)
  if (sell && !howTo && isToken(sell[2]) && isToken(sell[3]))
    return { type: "swap", from: sell[2]!, to: sell[3]!, ...(plainAmount(sell[1]) ? { amount: plainAmount(sell[1])! } : {}) }
  const buy = new RegExp(`^buy\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?${TOKEN}\\s+(?:with|using)\\s+(?:my\\s+)?${TOKEN}\\b`, "i").exec(text)
  if (buy && !howTo && isToken(buy[2]) && isToken(buy[3])) return { type: "swap", from: buy[3]!, to: buy[2]! }

  // Umbrella: stake, cooldown, unstake, claim rewards.
  const umbrella = /\bumbrella\b|\bstk\s?gho\b|\bsafety module\b/i.test(text)
  if (/^(?:start|begin|trigger|activate|initiate|kick off|run)\b.{0,30}\bcooldown\b|^cooldown\s+(?:my|the|all|\$?\d)/i.test(text)) {
    return { type: "action", product: "umbrella", kind: "cooldown", ...symbolOf(text) }
  }
  if (/^(?:claim|collect|harvest)\b.{0,30}\brewards?\b/i.test(text) && !/\bfees?\b/i.test(text))
    return { type: "action", product: "umbrella", kind: "claim", ...symbolOf(text) }
  const unstake = new RegExp(`^(?:unstake|withdraw|take out|pull out)\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?(?:my\\s+)?(?:${TOKEN}\\s+)?`, "i").exec(text)
  if (/^unstake\b/i.test(text) || (unstake && umbrella && /^(?:withdraw|take out|pull out)\b/i.test(text)))
    return { type: "action", product: "umbrella", kind: "unstake", ...symbolOf(text), ...amountOf(unstake?.[1]) }
  const stake = new RegExp(`^stake\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?(?:my\\s+)?(?:${TOKEN})?`, "i").exec(text)
  if (stake && !howTo) return { type: "action", product: "umbrella", kind: "stake", ...symbolOf(text), ...amountOf(stake[1]) }

  // Loops: close, deleverage, adjust the multiple, open.
  const loop = /\bloops?\b|\bleverage\b|\bmultipl(?:y|ier)\b/i.test(text)
  const leverage = /\b(\d+(?:\.\d+)?)\s*(?:x\b|\u00d7)/i.exec(text)?.[1]
  const loopNamed = [...tokensNamed(text), ...(/\bstable\b/i.test(text) ? ["stable"] : []), ...(/\bblue[- ]?chip\b/i.test(text) ? ["blue-chip"] : [])]
  if (loop && /^(?:close|unwind|exit|shut(?: down)?|end)\b/i.test(text))
    return { type: "action", product: "loop", kind: "close", named: loopNamed }
  if (/^(?:deleverage|lever down|de-?risk)\b/i.test(text) || (loop && /^(?:reduce|lower|decrease|cut|bring down)\b/i.test(text)))
    return { type: "action", product: "loop", kind: "deleverage", named: loopNamed, ...(leverage ? { leverage } : {}) }
  if (loop && !howTo && /^(?:adjust|change|set|increase|raise|bump|lever up|move|update|rebalance)\b/i.test(text))
    return { type: "action", product: "loop", kind: "loop", named: loopNamed, adjust: true, ...(leverage ? { leverage } : {}) }
  // "Add $500 to my ETH/USDT loop": dollars into a loop, by the pair it names.
  if (loop && !howTo && /^(?:add|put)\b.*\b(?:to|into|in)\b.*\bloop\b/i.test(text))
    return { type: "action", product: "loop", kind: "loop", named: loopNamed, ...(leverage ? { leverage } : {}) }
  if (!howTo && /^(?:(?:open|start|create) (?:an? )?)?loop\b|^(?:open|start|create) (?:an? )?(?:\d+(?:\.\d+)?\s*[x\u00d7] )?[a-z0-9.]+\s*\/\s*[a-z0-9.]+ loop\b/i.test(text) && (tokensNamed(text).length > 0 || !/[^\x00-\x7f]/.test(text)))
    return { type: "action", product: "loop", kind: "loop", named: tokensNamed(text.replace(/\b(?:using|with|of)\b.*$/i, "")), ...(leverage ? { leverage } : {}) }

  // Borrow: collect fees, remove collateral, repay, borrow.
  if (/^(?:collect|claim|harvest|withdraw)\b.{0,30}\bfees?\b/i.test(text))
    return { type: "action", product: "borrow", kind: "claim", named: tokensNamed(text) }
  if (/^(?:remove|withdraw|unpledge|take back|pull(?: out)?|take out)\b.{0,40}\b(?:collateral|lps?|liquidity|pledged|position)\b/i.test(text) || /^unpledge\b/i.test(text))
    return { type: "action", product: "borrow", kind: "remove", named: tokensNamed(text) }
  const repay = new RegExp(`^(?:repay|pay (?:back|off|down)|clear|settle)\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?(?:my\\s+|the\\s+)?(?:${TOKEN})?`, "i").exec(text)
  if (repay && (/^repay\b/i.test(text) || /\b(?:debt|loan|borrow\w*)\b/i.test(text)))
    return { type: "action", product: "borrow", kind: "repay", named: tokensNamed(text), ...symbolOf(text), ...amountOf(repay[1]) }
  const borrow = new RegExp(`^(?:borrow|draw|take out (?:a )?loan of)\\s+(?:another\\s+|more\\s+|some\\s+)?(?:${AMOUNT}\\s+)?(?:of\\s+|more\\s+)?${TOKEN}\\b`, "i").exec(text)
  if (borrow && !howTo && isToken(borrow[2]))
    return { type: "action", product: "borrow", kind: "borrow", symbol: borrow[2]!, named: tokensNamed(text), ...amountOf(borrow[1]) }

  // Earn: deposit and withdraw.
  const deposit = new RegExp(`^(?:deposit|supply|lend(?:\\s+out)?|put|add|park)\\s+(?:${AMOUNT}\\s+)?(?:(?:of|de)\\s+)?(?:my\\s+)?${TOKEN}\\b`, "i").exec(text)
  if (deposit && !howTo && isToken(deposit[2]) && (/^(?:deposit|supply|lend)\b/i.test(text) || /\b(?:earn|lend|lending|savings?)\b/i.test(text)))
    return { type: "action", product: "lend", kind: "deposit", symbol: deposit[2]!, ...amountOf(deposit[1]) }
  const withdraw = new RegExp(`^(?:withdraw|take out|pull out)\\s+(?:${AMOUNT}\\s+)?(?:of\\s+)?(?:my\\s+)?${TOKEN}\\b`, "i").exec(text)
  if (withdraw && isToken(withdraw[2])) return { type: "action", product: "lend", kind: "withdraw", symbol: withdraw[2]!, ...amountOf(withdraw[1]) }
  if (/^withdraw\b.{0,30}\b(?:from )?(?:earn|lend|savings)\b/i.test(text)) return { type: "action", product: "lend", kind: "withdraw", ...symbolOf(text) }
  return howTo ? null : foreignActionAsk(raw, unclear)
}

/**
 * A request to act inside a question that also asks something else ("What does Aave pay on Ethereum? Then deposit 100
 * USDC into Earn for me"): each sentence, and each part after "then" or "also", is read on its own, and the first that
 * asks to act is returned with its words. Null for a question with one part (actionAskFromPrompt reads it whole) or
 * none that acts (23 Dec review: the deposit got "I can't prepare it from here", no card).
 */
export function actionAskInClauses(prompt: string): { ask: ActionAsk; clause: string } | null {
  // What was taken back ("borrow 100 GHO. No wait, …") is never the part that acts.
  const clauses = normalizeAskAIPrompt((correctedRequest(prompt)?.after ?? prompt).trim())
    .split(/(?<=[.!?;])\s+|\s*,?\s+\b(?:and then|then|and also|also|after that|afterwards|plus)\b[,:]?\s+/i)
    .map((part) => part.trim())
    .filter(Boolean)
  if (clauses.length < 2) return null
  for (const clause of clauses) {
    if (namesAaveProtocol(clause)) continue
    const ask = actionAskFromPrompt(clause)
    if (ask) return { ask, clause }
  }
  return null
}

/**
 * The same requests in the app's other 12 languages, read loosely: the verb anywhere, with an amount and a token
 * ("pide prestado 100 USDC", "100 USDCを借りたい", "100 USDC 빌려줘"). An amount is required, so a question about
 * borrowing ("¿cuánto puedo pedir prestado?") stays a question.
 */
const FOREIGN_VERBS: ReadonlyArray<readonly [ForeignKind, RegExp]> = [
  ["swap", /^\s*swap(?!\p{L})|intercambi|cambia|troca|troqu|trocar|échange|echange|convertir|converti|tausch|wechsel|ruil|wissel|takas|değiştir|tukar|обменя|поменя|بدّل|بدل|استبدل|स्वैप|बदल|兑换|兌換|换成|換成|スワップ|交換|스왑|교환|바꿔/iu],
  ["sell", /(?<!\p{L})(?:vend[eao]|vendre|vends|vendez|verkauf\p{L}*|verkoop\p{L}*|прода\p{L}*|jual|بع|sat)(?!\p{L})|卖出?|賣|売|팔아/iu],
  ["buy", /(?<!\p{L})(?:compr[aeo]|comprar|achet\p{L}*|kauf\p{L}*|koop|kopen|купи\p{L}*|beli|اشتر|satın al)(?!\p{L})|买入?|買|사줘/iu],
  ["repay", /(?<!\p{L})zahl\p{L}*(?!\p{L}).*(?<!\p{L})zurück|(?<!\p{L})betaal(?!\p{L}).*(?<!\p{L})terug(?!\p{L})|(?<!\p{L})(?:pag(?:a|ue|o)|paie|paye[rz]?)(?!\p{L})|(?<!\p{L})los\s.*(?<!\p{L})af(?!\p{L})|devolver|devuelv|pagar|reembols|rembours|zurückzahl|zuruckzahl|tilg|terugbetal|aflos|geri öde|öde|bayar|lunasi|погас|верн|سدد|سداد|चुका|还款|還款|偿还|償還|返済|返す|상환|갚/iu],
  ["borrow", /prestad|(?<!\p{L})pr[eé]stame(?!\p{L})|emprest|emprunt|leihen|leih|lenen|leen|ödünç|borç al|pinjam|займ|занять|одолж|кредит|в долг|اقترض|استلف|उधार|借|빌려|빌리|대출/iu],
  ["withdraw", /retirar|retira|sacar|(?<!\p{L})saca(?!\p{L})|(?<!\p{L})heb\p{L}*\s.*(?<!\p{L})ab(?!\p{L})|(?<!\p{L})neem\s.*(?<!\p{L})op(?!\p{L})|saque|retirer|retire|abheb|auszahl|opnemen|haal|çek|tarik|вывест|вывод|(?<!\p{L})вывед\p{L}*(?!\p{L})|снять|сними|اسحب|سحب|निकाल|取出|提取|提现|提現|引き出|出金|인출|출금|빼/iu],
  ["deposit", /(?<!\p{L})(?:deposita|depot|dépôt|prest(?:a|e|ar|o)|prête[rz]?|вложи\p{L}*|положи\p{L}*)(?!\p{L})|(?<!\p{L})(?:pon(?:er|ga)?|met[es]?|mets|mettez|coloca\p{L}*|coloque|põe|place[rz]?|leg|zet|stop|taruh|koy)(?!\p{L}).*(?<!\p{L})earn(?!\p{L})|(?<!\p{L})zahl\p{L}*(?!\p{L}).*(?<!\p{L})ein(?!\p{L})|depositar|deposite|deposito|depósit|deponeren|ingresar|aportar|déposer|deposer|dépose|einzahl|hinterleg|storten|stort|yatır|setor|simpan|внест|внеси|депозит|положить|أودع|إيداع|ايداع|जमा|存入|存款|存|預け|入金|예치|입금|맡겨/iu],
  ["stake", /stakear|staken|staking|(?<!\p{L})stake (?:et|yap)(?!\p{L})|خزن|خزّن|застейк|стейк|स्टेक|质押|質押|ステーク|스테이킹/iu],
]
// Every word above is another language's: an English sentence ("I deposited 100 USDC") never reads as a request here.
type ForeignKind = "sell" | "buy" | "swap" | "repay" | "borrow" | "withdraw" | "deposit" | "stake"

/**
 * "No pidas prestado 100 USDC", "nicht leihen", "借りないで": a request not to act opened the card in 11 languages
 * (24 Dec). "No, deposita 100 USDC" answers something and then asks: its first word is not the request's.
 */
const FOREIGN_NO_THEN = /^\s*(?:no|non|não|nao|nein|nee|нет|tidak|hayır|नहीं|لا|不|いいえ|아니요?)\s*[,.!;:，、。]\s*/iu
const FOREIGN_NEGATION =
  /(?<!\p{L})(?:no(?!\s+(?:umbrella|earn|borrow|loop|spoke|pool|mercado)(?!\p{L}))|nunca|jamás|não|nao|nem|ne|n['’]\p{L}+|pas|jamais|nicht|kein\p{L}*|nie(?:mals)?|niet|geen|nooit|не|никогда|jangan|tidak|nggak|enggak|gak|मत|नहीं|لا|لن|ليس|değil|(?:al|yatır|çek|öde|değiştir|gönder|yap|et|sat)m[ae](?:y[ıi]n(?:[ıi]z)?)?)(?!\p{L})|不要|不想|不用|不需要|别|別|勿|しない|するな|りない|けない|さない|たくない|えない|やめ|지\s?마|지\s?않|안\s?할|말아/iu

const FOREIGN_LOOP = /(?<![a-z])loops?(?![a-z])|循环|循環|ループ|루프|لوب|लूप|(?<!\p{L})(?:boucles?|луп\p{L}*)(?!\p{L})/iu
const FOREIGN_CLOSE =
  /(?<!\p{L})(?:cierra|cerrar|cierre|ferme[rz]?|clôture[rz]?|schlie(?:ß|ss)\p{L}*|sluit\p{L}*|kapat\p{L}*|feche|fecha|fechar|encerr\p{L}*|tutup|закр\p{L}*|أغلق|اغلق|إغلاق)(?!\p{L})|बंद|关闭|關閉|关掉|平仓|閉じ|解消|닫|종료/iu
const FOREIGN_LOWER =
  /(?<!\p{L})(?:reduce|reducir|reduzca|baja|bajar|rédui\p{L}*|diminu\p{L}*|baisse[rz]?|reduzier\p{L}*|senk\p{L}*|verlaag|azalt\p{L}*|düşür\p{L}*|reduz\p{L}*|kurangi|turunkan|уменьш\p{L}*|сниз\p{L}*|خفض|قلل)(?!\p{L})|कम कर|घटा|降低|减少|減少|下げ|낮춰|줄여/iu

/** "Soll ich…", "…ne olur", "吗": asks about closing instead of asking for it. "Wie schließe ich…" keeps its card, as in English. */
const FOREIGN_ASKS =
  /[?？؟¿]|吗|嗎|什么时候|何时|いつ|ですか|かな|나요|까요|(?<!\p{L})(?:soll(?:te)?|debo|deber[ií]a|dois-je|devo|moet ik|ne olur|olur mu|kapalı|क्या|कब|هل|متى|что будет|стоит ли|когда|kapan|haruskah)(?!\p{L})/iu
const FOREIGN_HOW_DO_I = /^\s*¿?\s*(?:c[oó]mo|comment|wie|hoe|как|nasıl|bagaimana|cara|كيف|怎么|如何|どうやって|어떻게)/iu
/** "你能告诉我借 100 USDC 的利率吗": the rate is asked, whatever the verb. */
const FOREIGN_RATE = /利率|金利|이자율|(?<!\p{L})(?:tasas?|taux|zinss[aä]tze?|zinsen|taxas?|faiz oranı|suku bunga|ставк\p{L}*|ब्याज दर)(?!\p{L})/iu

/** The held loop a request in another language closes or lowers: "Ferme mon Loop ETH / GHO", "关闭我的 ETH / GHO 循环". */
function foreignLoopAsk(text: string): ActionAsk | null {
  if (!FOREIGN_LOOP.test(text) || (FOREIGN_ASKS.test(text) && !FOREIGN_HOW_DO_I.test(text))) return null
  const kind = FOREIGN_CLOSE.test(text) ? "close" : FOREIGN_LOWER.test(text) ? "deleverage" : null
  if (!kind) return null
  const leverage = kind === "deleverage" ? /(\d+(?:\.\d+)?)\s*(?:x(?![a-z])|×|倍|배)/i.exec(text)?.[1] : undefined
  return { type: "action", product: "loop", kind, named: tokensNamed(text), ...(leverage ? { leverage } : {}) }
}

function foreignActionAsk(written: string, unclear = false): ActionAsk | null {
  const raw = written.replace(FOREIGN_NO_THEN, "")
  if (FOREIGN_NEGATION.test(raw) || FOREIGN_RATE.test(raw)) return null
  // Spaces between numbers, tickers and the scripts written without spaces, so "100USDC" and "借100USDC" read as words.
  const text = raw
    .toLowerCase()
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])([a-z0-9$])/gu, "$1 $2")
    .replace(/([a-z0-9])([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/gu, "$1 $2")
  const loop = foreignLoopAsk(text)
  if (loop) return loop
  const amount = /(?:^|[^\d.,])(\$?\d[\d,]*(?:\.\d+)?k?)(?![\d])/.exec(text)?.[1]
  const tokens = tokensNamed(text)
  const verbs = text.replace(ENGLISH_LOOKALIKES, " ")
  const kind = FOREIGN_VERBS.find(([, verb]) => verb.test(verbs))?.[0]
  // An amount that reads two ways ("1,234 ETH") is still a request: the card opens and asks how much.
  const value = plainAmount(amount)
  if (!kind || (!value && !unclear) || tokens.length === 0) return null
  const amountPart = value ? { amount: value } : {}
  const symbol = tokens[0]!
  switch (kind) {
    // "Compra 1 ETH con USDC": the amount is of what is bought, so the card asks how much to pay, as in English.
    case "buy":
      return tokens.length >= 2 ? { type: "swap", from: tokens[1]!, to: tokens[0]! } : null
    case "sell":
    case "swap":
      return tokens.length >= 2 ? { type: "swap", from: tokens[0]!, to: tokens[1]!, ...amountPart } : null
    case "repay":
      return { type: "action", product: "borrow", kind: "repay", named: tokens, symbol, ...amountPart }
    case "borrow":
      return { type: "action", product: "borrow", kind: "borrow", symbol, named: tokens, ...amountPart }
    case "withdraw":
      return { type: "action", product: "lend", kind: "withdraw", symbol, ...amountPart }
    case "deposit":
      return { type: "action", product: "lend", kind: "deposit", symbol, ...amountPart }
    case "stake":
      return { type: "action", product: "umbrella", kind: "stake", symbol, ...amountPart }
  }
}

function symbolOf(text: string): { symbol?: string } {
  const symbol = firstToken(text)
  return symbol ? { symbol } : {}
}

function amountOf(raw: string | undefined): { amount?: string } {
  const amount = plainAmount(raw)
  return amount ? { amount } : {}
}

export type ActionCard = {
  proposed: true
  type: "action"
  product: "lend" | "borrow" | "loop" | "umbrella"
  kind: string
  assetId?: string
  marketId?: string
  amount?: string
  leverage?: string
  label?: string
  confirm: "wallet"
}
export type SwapCard = { proposed: true; type: "swap"; from: string; to: string; amount?: string; confirm: "wallet" }

/**
 * No card runs by itself (Josue, 23 Dec: "it's every action"): the first message opens the card filled in, the reply
 * asks about anything still open (`choices`), and the card runs only on the asker's typed or spoken "yes".
 */
const ORDINALS: Readonly<Record<string, number>> = { first: 0, "1st": 0, one: 0, second: 1, "2nd": 1, two: 1, third: 2, "3rd": 2, three: 2, fourth: 3, "4th": 3, four: 3 }
const PICK_STOP = new Set(["the", "one", "that", "this", "use", "with", "on", "against", "please", "position", "account", "loop", "pool", "spoke", "market", "collateral", "stake", "debt", "my", "and", "for", "lp"])

/**
 * Which of the card's `choices` a short reply names: an ordinal ("the second one", "last") or words only one choice
 * holds ("the EURC one", "aura weth"). Null when it names none or several.
 */
export function pickChoice(reply: string, choices: readonly string[]): string | null {
  if (choices.length < 2) return null
  const words = reply.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
  if (words.includes("last")) return choices[choices.length - 1]!
  const ordinal = words.find((word) => word in ORDINALS)
  const keys = words.filter((word) => word.length >= 2 && !PICK_STOP.has(word) && !(word in ORDINALS))
  if (keys.length > 0) {
    const family = (word: string) => word.replace(/^w(eth|btc)$/, "$1").replace(/^stk/, "")
    const hits = choices.filter((choice) => {
      const parts = choice.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean).map(family)
      return keys.every((key) => parts.some((part) => part === family(key) || part.startsWith(family(key))))
    })
    if (hits.length === 1) return hits[0]!
    if (hits.length > 1) return null
  }
  return ordinal !== undefined ? (choices[ORDINALS[ordinal]!] ?? null) : null
}

/** Whether a message is short enough to be an answer to "which one?" rather than a new question. */
export function isChoiceReply(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 8 && !/[?]\s*$/.test(text.trim())
}

/** The rows with the asker's pick first; the rest keep their order. */
function pickedFirst<T>(rows: readonly T[], label: (row: T) => string, pick: string | undefined): T[] {
  if (!pick) return [...rows]
  const hit = rows.filter((row) => label(row) === pick)
  return hit.length ? [...hit, ...rows.filter((row) => label(row) !== pick)] : [...rows]
}

/** What the reply may offer as "which one?": two or more, else nothing to ask. */
const choicesOf = (labels: readonly string[]) => {
  const unique = [...new Set(labels)]
  return unique.length > 1 ? { choices: unique } : {}
}

export type ResolvedAction =
  /** The card is clear: it opens on this proposal. `shown` is what the reply may say about it. */
  | { kind: "card"; proposal: ActionCard | SwapCard; shown: Record<string, unknown>; choices?: string[] }
  /** The wallet holds nothing this acts on: no card, and the reply says what is missing. */
  | { kind: "none"; missing: string; shown: Record<string, unknown> }
  /** Nothing here to decide it with: the model reads the portfolio and proposes. */
  | { kind: "model" }

const lpName = (lp: readonly string[]) => lp.map((symbol) => symbol.toUpperCase()).join(" / ")
/** Said with a request on an LP they do not hold: the reply asks, and no other LP is put in its place. */
const askWhichLp = { ask: "which of these they want to use instead" }

const card = (proposal: Omit<ActionCard, "proposed" | "type" | "confirm">): ActionCard => ({
  proposed: true,
  type: "action",
  ...Object.fromEntries(Object.entries(proposal).filter(([, value]) => value !== undefined)),
  confirm: "wallet",
}) as ActionCard

/** The rows whose pair holds every token named (all rows when none is named), the largest first. */
function byPair<T extends { pair: string }>(rows: readonly T[], named: readonly string[], size: (row: T) => number): T[] {
  const family = (symbol: string) => (symbol === "eth" ? "weth" : symbol === "btc" ? "wbtc" : symbol)
  const wanted = named.filter(isToken).map(family)
  // "my stable loop", "the blue-chip loop": words of the row's own name.
  const hints = named.filter((word) => !isToken(word))
  return rows
    .filter((row) => {
      const pair = pairSymbols(row.pair).map(family)
      const name = row.pair.toLowerCase()
      return wanted.every((symbol) => pair.includes(symbol)) && hints.every((hint) => name.includes(hint))
    })
    .sort((a, b) => size(b) - size(a))
}

/** Whether the tab was still reading this part of the portfolio ("loops", "borrow accounts") when it sent it. */
const unread = (snapshot: SandboxSnapshot, part: string) => (snapshot.notReadYet ?? []).some((name) => name.toLowerCase().includes(part))

const sameSymbol = (a: string | undefined, b: string | undefined) => {
  const norm = (value: string | undefined) => (value ?? "").toLowerCase().replace(/^stk/, "").replace(/^w(eth|btc)$/, "$1")
  return Boolean(a && b) && norm(a) === norm(b)
}

/**
 * The card a request opens on. `snapshot` is the asker's positions (the Sandbox tab's, a connected tab's live read, or
 * the wallet's indexed chain positions); null when the turn has none, where a held-position request goes to the model.
 */
export function resolveActionAsk(ask: ActionAsk, snapshot: SandboxSnapshot | null): ResolvedAction {
  const resolved = resolveCard(ask, snapshot)
  if (!ask.share || resolved.kind !== "card" || resolved.proposal.amount) return resolved
  const amount = shareAmount(resolved.proposal, ask.share, snapshot)
  if (!amount) return resolved
  return { ...resolved, proposal: { ...resolved.proposal, amount }, shown: { ...resolved.shown, amount } }
}

/**
 * A part of what a card acts on, in its token: the debt a Repay pays, the supply or stake a withdrawal takes from, else
 * the wallet's balance. Undefined when the figure is not known here, so the card asks. On a real network "all" stays
 * the card's own Max: a debt still grows, and ETH pays the gas.
 */
export function shareAmount(proposal: CardLike, share: number, snapshot: SandboxSnapshot | null): string | undefined {
  if (!snapshot || !(share > 0) || share > 1 || (share === 1 && snapshot.source === "wallet")) return undefined
  const symbol = tokenOf(proposal.type === "swap" ? proposal.from : proposal.assetId)
  if (!symbol) return undefined
  const exact = <T extends { symbol: string }>(rows: readonly T[]) => {
    const own = rows.filter((row) => row.symbol.toLowerCase() === symbol)
    return own.length ? own : rows.filter((row) => sameSymbol(row.symbol, symbol))
  }
  const held = (rows: readonly { symbol: string; amount: number }[]) => exact(rows).reduce((sum, row) => sum + (Number.isFinite(row.amount) ? row.amount : 0), 0)
  const total = (): number => {
    switch (proposal.type === "swap" ? "swap" : `${proposal.product}:${proposal.kind}`) {
      case "swap":
      case "lend:deposit":
      case "umbrella:stake":
        return unread(snapshot, "wallet") ? 0 : held(snapshot.wallet)
      case "lend:withdraw":
        return held(snapshot.lend)
      case "umbrella:unstake":
        return held(snapshot.umbrella ?? [])
      case "borrow:repay": {
        const debt = snapshot.borrow.find((row) => row.marketId === proposal.marketId)?.debts.find((row) => row.assetId === proposal.assetId || sameSymbol(row.symbol, symbol))
        const price = debt ? priceOf(debt.symbol.toLowerCase(), snapshot) : null
        return debt && price ? debt.usd / price : 0
      }
      default:
        return 0
    }
  }
  const part = total() * share
  // A part of a large balance is filled as a person would type it: half of 7,370.468 USDC opened as 3,685.234072.
  return decimals(share < 1 && part >= 100 ? Math.floor(part * 100) / 100 : part) || undefined
}

/** Whether a position is on the LP they wrote ("BRETT/WETH"), both tokens and nothing else. */
function isLp(pair: string, lp: readonly string[] | undefined): boolean {
  if (!lp) return true
  const family = (symbol: string) => (symbol === "eth" ? "weth" : symbol === "btc" ? "wbtc" : symbol)
  const tokens = pairSymbols(pair).map(family)
  return lp.map(family).every((symbol) => tokens.includes(symbol))
}

/**
 * The pledged LP the chat was about, for a borrow that names none: the last one written in `texts` (newest first), when
 * it lends the token and has room for the amount. "那就借 2000 USDC 吧" after the cbBTC / WETH LP opened on EURC / USDC.
 */
export function discussedLp(ask: ActionAsk, snapshot: SandboxSnapshot | null, texts: readonly string[]): string | null {
  if (!snapshot || ask.type !== "action" || ask.product !== "borrow" || ask.kind !== "borrow" || ask.lp || ask.pick || ask.named.some((symbol) => symbol !== ask.symbol)) return null
  const pledged = snapshot.borrow.filter((row) => row.marketId && row.collateralUsd > 0)
  for (const text of texts) {
    const written = [...text.matchAll(/(?<![\p{Script=Latin}\d.])([a-z][a-z0-9.]{1,11})\s?[/-]\s?([a-z][a-z0-9]{1,11})(?![\p{Script=Latin}\d])/giu)].map((hit) => [hit[1]!.toLowerCase(), hit[2]!.toLowerCase()])
    const about = [...new Set(pledged.filter((row) => written.some((lp) => isLp(row.pair, lp))).map((row) => row.pair))]
    if (about.length === 0) continue
    if (about.length > 1) return null
    const usd = ask.amount ? Number(ask.amount) * (priceOf(ask.symbol, snapshot) ?? NaN) : 0
    const row = pledged.find((account) => account.pair === about[0] && (!account.lends || !ask.symbol || account.lends.some((symbol) => sameSymbol(symbol, ask.symbol))) && account.availableUsd > 0 && account.availableUsd >= usd)
    return row?.pair ?? null
  }
  return null
}

function resolveCard(ask: ActionAsk, snapshot: SandboxSnapshot | null): ResolvedAction {
  if (ask.type === "swap") {
    if (ask.from === ask.to) return { kind: "none", missing: "two different tokens", shown: {} }
    return {
      kind: "card",
      proposal: { proposed: true, type: "swap", from: ask.from, to: ask.to, ...(ask.amount ? { amount: ask.amount } : {}), confirm: "wallet" },
      shown: { cardShown: "Swap", from: ask.from.toUpperCase(), to: ask.to.toUpperCase(), ...(ask.amount ? { amount: ask.amount } : {}) },
    }
  }
  switch (ask.product) {
    case "lend": {
      if (ask.kind === "deposit") {
        // "Deposit half of that", with nothing said before to go on: an empty card, and the reply asks.
        if (!ask.symbol) return { kind: "card", proposal: card({ product: "lend", kind: "deposit" }), shown: { cardShown: "Earn deposit", token: "not chosen: ask which token and how much" } }
        return {
          kind: "card",
          proposal: card({ product: "lend", kind: "deposit", assetId: ask.symbol, amount: ask.amount }),
          shown: { cardShown: "Earn deposit", token: ask.symbol.toUpperCase(), ...(ask.amount ? { amount: ask.amount } : {}) },
        }
      }
      if (!snapshot) return ask.symbol ? { kind: "card", proposal: card({ product: "lend", kind: "withdraw", assetId: ask.symbol, amount: ask.amount }), shown: { cardShown: "Earn withdraw", token: ask.symbol.toUpperCase() } } : { kind: "model" }
      const rows = pickedFirst(
        snapshot.lend.filter((row) => row.amount > 0 && (!ask.symbol || sameSymbol(row.symbol, ask.symbol))).sort((a, b) => b.valueUsd - a.valueUsd),
        (row) => row.symbol,
        ask.pick,
      )
      const row = rows[0]
      if (!row) return { kind: "none", missing: ask.symbol ? `an Earn supply of ${ask.symbol.toUpperCase()}` : "an Earn supply", shown: { earnSupplies: snapshot.lend.map((r) => r.symbol) } }
      return {
        kind: "card",
        proposal: card({ product: "lend", kind: "withdraw", assetId: row.symbol.toLowerCase(), amount: ask.amount }),
        shown: { cardShown: "Earn withdraw", token: row.symbol, suppliedAmount: row.amount, ...(ask.amount ? { amount: ask.amount } : { amount: "they enter it, or Max" }), ...choicesOf(ask.pick ? [] : rows.map((r) => r.symbol)) },
        ...choicesOf(ask.pick ? [] : rows.map((r) => r.symbol)),
      }
    }
    case "borrow": {
      if (ask.kind === "borrow") {
        if (!snapshot) return { kind: "card", proposal: card({ product: "borrow", kind: "borrow", assetId: ask.symbol, amount: ask.amount }), shown: { cardShown: "Borrow", token: ask.symbol?.toUpperCase() } }
        // Only an account whose market lends the token: weETH / WETH lends ETH and GHO, not USDC, so "borrow 100 USDC"
        // opened there would switch to another market while the reply named weETH / ETH (23 Dec live Sandbox). A row
        // from a tab that does not say what it lends stays a candidate.
        const lendsIt = (row: { lends?: string[] }) => !ask.symbol || !row.lends || row.lends.some((symbol) => sameSymbol(symbol, ask.symbol))
        const pledged = snapshot.borrow.filter((row) => row.marketId && row.collateralUsd > 0)
        const ranked = ask.lp
          ? pledged.filter((row) => isLp(row.pair, ask.lp) && lendsIt(row)).sort((a, b) => b.availableUsd - a.availableUsd)
          : byPair(pledged.filter(lendsIt), ask.named.filter((s) => s !== ask.symbol), (row) => row.availableUsd)
        // Accounts with room first; the asker's pick before all.
        const accounts = pickedFirst([...ranked.filter((row) => row.availableUsd > 0), ...ranked.filter((row) => !(row.availableUsd > 0))], (row) => row.pair, ask.pick)
        const account = accounts[0]
        // The LP they named and hold, not pledged yet, is still the one; never another in its place.
        const walletLps = (snapshot.walletLps ?? []).filter((row) => isLp(row.pair, ask.lp))
        const lpPledged = ask.lp ? pledged.some((row) => isLp(row.pair, ask.lp)) : pledged.length > 0
        if (!account && ask.lp && (lpPledged || walletLps.length === 0))
          return {
            kind: "none",
            missing: `a ${lpName(ask.lp)} LP${lpPledged && ask.symbol ? ` that lends ${ask.symbol.toUpperCase()}` : " to borrow against"}`,
            shown: { ...askWhichLp, borrowAccounts: pledged.filter(lendsIt).map((row) => ({ pair: row.pair, availableToBorrowUsd: row.availableUsd })), unpledgedLps: (snapshot.walletLps ?? []).slice(0, 10).map((row) => row.pair) },
          }
        if (!account && lpPledged && ask.symbol)
          return {
            kind: "none",
            missing: `a Borrow account that lends ${ask.symbol.toUpperCase()}`,
            shown: { borrowAccounts: pledged.map((row) => ({ pair: row.pair, ...(row.lends ? { lends: row.lends } : {}) })) },
          }
        if (account)
          return {
            kind: "card",
            proposal: card({ product: "borrow", kind: "borrow", marketId: account.marketId, assetId: ask.symbol, amount: ask.amount, label: account.pair }),
            shown: { cardShown: "Borrow", token: ask.symbol?.toUpperCase(), amount: ask.amount, against: account.pair, availableToBorrowUsd: account.availableUsd, ...choicesOf(ask.pick ? [] : accounts.map((row) => row.pair)) },
            ...choicesOf(ask.pick ? [] : accounts.map((row) => row.pair)),
          }
        // No Borrow account yet: the Borrow card on the largest unpledged LP pledges it and borrows in one confirmation.
        const lps = pickedFirst([...walletLps].sort((a, b) => b.valueUsd - a.valueUsd), (row) => row.pair, ask.pick)
        const lp = lps[0]
        if (lp)
          return {
            kind: "card",
            proposal: card({ product: "borrow", kind: "borrow", marketId: lp.marketId, assetId: ask.symbol, amount: ask.amount, label: lp.pair }),
            shown: { cardShown: "Borrow", token: ask.symbol?.toUpperCase(), amount: ask.amount, pledgesLp: lp.pair, lpValueUsd: lp.valueUsd, canBorrowIfPledgedUsd: lp.canBorrowUsd, ...choicesOf(ask.pick ? [] : lps.map((row) => row.pair)) },
            ...choicesOf(ask.pick ? [] : lps.map((row) => row.pair)),
          }
        return { kind: "none", missing: "collateral to borrow against (an LP to pledge)", shown: { borrowAccounts: 0, unpledgedLps: 0 } }
      }
      if (!snapshot || unread(snapshot, "borrow")) return { kind: "model" }
      const accounts = snapshot.borrow.filter((row) => row.marketId)
      if (ask.kind === "repay") {
        const debtLabel = ({ row, debt }: { row: (typeof accounts)[number]; debt: (typeof accounts)[number]["debts"][number] }) => `${debt.symbol} on ${row.pair}`
        const sorted = accounts
          .flatMap((row) => row.debts.filter((debt) => debt.usd > 0).map((debt) => ({ row, debt })))
          .filter(({ row }) => isLp(row.pair, ask.lp))
          .filter(({ debt }) => !ask.symbol || sameSymbol(debt.symbol, ask.symbol) || sameSymbol(debt.assetId?.split(/[:/_-]/).pop(), ask.symbol))
          .sort((a, b) => b.debt.usd - a.debt.usd)
        const debts = pickedFirst(sorted, debtLabel, ask.pick)
        const owed = debts[0]
        if (!owed)
          return { kind: "none", missing: `${ask.symbol ? `a ${ask.symbol.toUpperCase()} debt in a Borrow account` : "a Borrow debt"}${ask.lp ? ` on ${lpName(ask.lp)}` : ""}`, shown: { ...(ask.lp ? { ...askWhichLp, debtsByLp: accounts.flatMap((row) => row.debts.filter((debt) => debt.usd > 0).map((debt) => debtLabel({ row, debt }))) } : {}), debts: accounts.flatMap((row) => row.debts.map((d) => d.symbol)), loopDebts: snapshot.loops.map((row) => `${row.debtSymbol} on ${row.pair}`) } }
        return {
          kind: "card",
          proposal: card({ product: "borrow", kind: "repay", marketId: owed.row.marketId, assetId: owed.debt.assetId ?? owed.debt.symbol.toLowerCase(), amount: ask.amount, label: owed.row.pair }),
          shown: { cardShown: "Repay", token: owed.debt.symbol, ...owedInToken(snapshot, owed.debt.symbol, owed.debt.usd), debtUsd: owed.debt.usd, account: owed.row.pair, ...(ask.amount ? { amount: ask.amount } : { amount: "they enter it, or Max for all" }), ...choicesOf(ask.pick ? [] : debts.map(debtLabel)) },
          ...choicesOf(ask.pick ? [] : debts.map(debtLabel)),
        }
      }
      const held = pickedFirst(byPair(accounts.filter((row) => row.collateralUsd > 0 && isLp(row.pair, ask.lp)), ask.lp ? [] : ask.named, (row) => row.collateralUsd), (row) => row.pair, ask.pick)
      const account = held[0]
      if (!account) return { kind: "none", missing: `${ask.kind === "claim" ? "a pledged LP with fees to collect" : "pledged collateral"}${ask.lp ? ` on ${lpName(ask.lp)}` : ""}`, shown: { ...(ask.lp ? askWhichLp : {}),  borrowAccounts: accounts.map((row) => row.pair) } }
      return {
        kind: "card",
        proposal: card({ product: "borrow", kind: ask.kind, marketId: account.marketId, label: account.pair }),
        shown: { cardShown: ask.kind === "claim" ? "Collect fees" : "Remove collateral", lp: account.pair, collateralUsd: account.collateralUsd, debtUsd: account.debtUsd, ...choicesOf(ask.pick ? [] : held.map((row) => row.pair)) },
        ...choicesOf(ask.pick ? [] : held.map((row) => row.pair)),
      }
    }
    case "loop": {
      if (!snapshot || unread(snapshot, "loop")) return { kind: "model" }
      // Opening a loop on a pair is lib/askAI/pledge.ts's loopProposal; here the wallet's own loops are acted on.
      if (ask.kind === "loop" && !ask.adjust) return { kind: "model" }
      const loops = pickedFirst(byPair(snapshot.loops.filter((row) => row.marketId && row.collateralUsd > 0), ask.named, (row) => row.debtUsd), (row) => row.pair, ask.pick)
      const held = loops[0]
      if (!held) return { kind: "none", missing: ask.named.length ? `a loop on ${ask.named.map((s) => s.toUpperCase()).join(" / ")}` : "a loop", shown: { loops: snapshot.loops.map((row) => row.pair) } }
      const title = ask.kind === "close" ? "Close loop" : ask.kind === "deleverage" ? "Deleverage" : "Loop"
      return {
        kind: "card",
        proposal: card({ product: "loop", kind: ask.kind, marketId: held.marketId, leverage: ask.leverage, label: held.pair }),
        shown: { cardShown: title, loop: held.pair, currentLeverage: held.leverage, ...(ask.leverage ? { targetLeverage: `${ask.leverage}x` } : {}), ...choicesOf(ask.pick ? [] : loops.map((row) => row.pair)) },
        ...choicesOf(ask.pick ? [] : loops.map((row) => row.pair)),
      }
    }
    case "umbrella": {
      if (ask.kind === "stake")
        return {
          kind: "card",
          proposal: card({ product: "umbrella", kind: "stake", assetId: ask.symbol, amount: ask.amount }),
          shown: { cardShown: "Umbrella stake", token: ask.symbol?.toUpperCase(), ...(ask.amount ? { amount: ask.amount } : {}) },
        }
      // Unstaking is never instant: "unstake all my GHO right now" answered with no card and no word of the cooldown
      // (23 Dec Sandbox QA). The tab does not always know whether a cooldown runs, so the card's Unstake tab shows it.
      const cooldown =
        ask.kind === "unstake"
          ? { cooldown: "Unstaking needs a finished cooldown. If none is running, start it on the card's Cooldown tab first; Unstake opens once it ends." }
          : {}
      // A tab that sent no Umbrella rows (an older tab, or one still reading them) says nothing about the stakes.
      if (!snapshot?.umbrella || unread(snapshot, "umbrella"))
        return { kind: "card", proposal: card({ product: "umbrella", kind: ask.kind, assetId: ask.symbol, amount: ask.amount }), shown: { cardShown: `Umbrella ${ask.kind}`, token: ask.symbol?.toUpperCase(), ...cooldown } }
      const stakes = pickedFirst(
        (snapshot.umbrella ?? []).filter((row) => row.amount > 0 && (!ask.symbol || sameSymbol(row.symbol, ask.symbol))).sort((a, b) => b.valueUsd - a.valueUsd),
        (row) => row.symbol,
        ask.pick,
      )
      const stake = stakes[0]
      if (!stake) return { kind: "none", missing: ask.symbol ? `an Umbrella stake of ${ask.symbol.toUpperCase()}` : "an Umbrella stake", shown: { umbrellaStakes: (snapshot.umbrella ?? []).map((row) => row.symbol) } }
      return {
        kind: "card",
        proposal: card({ product: "umbrella", kind: ask.kind, assetId: stake.symbol.toLowerCase(), amount: ask.amount }),
        shown: { cardShown: `Umbrella ${ask.kind}`, token: stake.symbol, staked: stake.amount, ...(stake.inCooldown ? { inCooldown: true, ...(ask.kind === "unstake" ? cooldownLeft(stake, snapshot.asOf) : {}) } : cooldown), ...choicesOf(ask.pick ? [] : stakes.map((row) => row.symbol)) },
        ...choicesOf(ask.pick ? [] : stakes.map((row) => row.symbol)),
      }
    }
  }
}

/** How long a running cooldown still has: "3 days", or hours on its last day. Empty once it is over. */
function cooldownLeft(stake: { inCooldown?: boolean; cooldownEndsAt?: number | null }, now: number): { cooldownLeft?: string } {
  const left = stake.inCooldown && stake.cooldownEndsAt ? stake.cooldownEndsAt - now : 0
  if (!(left > 0)) return {}
  const hours = Math.ceil(left / 3_600_000)
  const [count, unit] = hours > 24 ? [Math.ceil(hours / 24), "day"] : [hours, "hour"]
  return { cooldownLeft: `${count} ${unit}${count === 1 ? "" : "s"}` }
}

/**
 * "Yes, but make it 5", "no, I meant 5 USDC", "mejor 5", "改成5": the last card with the new amount (or multiple, on a
 * loop). Read by its figure, so it holds in every language: one figure in a few words, no question, no other token.
 * Null when it says anything else ("Can't change the amount from here" was the answer, 24 Dec).
 */
export function amendedCard(payload: Record<string, unknown>, message: string, snapshot: SandboxSnapshot | null = null): Record<string, unknown> | null {
  if (/[?？؟]/.test(message)) return null
  const share = shareReply(message)
  if (share) {
    const proposal = payload as Parameters<typeof cardNeedsAmount>[0]
    const { amount: _amount, ...rest } = payload
    if (!cardNeedsAmount(rest as Parameters<typeof cardNeedsAmount>[0])) return null
    // A part of a figure not known here empties the card, so a yes never runs the amount they just changed.
    const amount = shareAmount(proposal, share, snapshot)
    return amount ? { ...rest, amount } : rest
  }
  const { text: written, unclear } = withPlainAmounts(message)
  const text = written.replace(REFUSED_TOKEN, (words, token: string) => (ASK_AI_PRICE_SYMBOLS.has(token.toLowerCase()) ? " " : words))
  const words = text.trim().split(/\s+/)
  const figures = [...text.matchAll(/(?<![\p{Script=Latin}\d.])(\d+(?:\.\d+)?)\s*(%|x(?![a-z]))?/giu)]
  if (unclear || words.length > 9 || figures.length !== 1 || !(Number(figures[0]![1]) > 0) || figures[0]![2] === "%") return null
  const tokens = text.toLowerCase().split(/[^a-z0-9.]+/).filter((word) => ASK_AI_PRICE_SYMBOLS.has(word))
  const own = [payload.assetId, payload.from].flatMap((value) => (typeof value === "string" ? [value.toLowerCase(), lastPart(value)] : []))
  if (payload.product === "loop" ? tokens.some((token) => !/^(?:usdc|usdt|gho|dai|usds)$/.test(token)) : tokens.some((token) => !own.includes(token))) return null
  // An LP is pledged whole, and a close or a claim has no amount.
  if (payload.kind === "close" || payload.kind === "claim" || payload.kind === "supply") return null
  if (figures[0]![2]) return payload.product === "loop" ? { ...payload, leverage: figures[0]![1]! } : null
  return { ...payload, amount: figures[0]![1]! }
}

const lastPart = (id: string) => (id.split(/[:/_-]/).pop() ?? id).toLowerCase()
/** "GHO, not USDC": the token they do not want. */
const REFUSED_TOKEN = /(?<!\p{L})(?:and\s+)?(?:not|instead of|rather than|no|en vez de|en lugar de|pas|au lieu de|nicht|statt|niet|bukan|não|não|не|不是|不要)\s*([a-z][a-z0-9.]{1,9})(?![\p{Script=Latin}\d])/giu

/** "Half, I said", "make it 50%", "all of it": a waiting card's amount as a part. Null when the reply says more. */
function shareReply(message: string): number | null {
  const said = message.trim().replace(/[.!]+$/, "")
  const words =
    /^(?:(?:no|yes|ok(?:ay)?|actually|sorry|wait|just|only|make it|change it to|i said|i meant|i mean|use|do)(?!\p{L})[\s,.:-]*)*((?:three[- ]quarters|two[- ]thirds|(?:a |one )?(?:quarter|fourth|third|half)|all|max|everything|[123]\/[234]|\d+(?:\.\d+)?\s*(?:%|percent)))(?:\s+(?:of\s+)?(?:it|that|them|this|my\s+(?:[a-z0-9.]+\s+)?(?:debt|balance|deposit|stake|supply)))?(?:[\s,.-]+(?:i said|i meant|please|instead|then|only|not all))*$/iu.exec(said)
  return words ? shareNamed(words[1]!) : null
}

/**
 * "Actually make it 500, and GHO not USDC" on a waiting card: the same action with another token, as a new request, so
 * its market, balance and blockers are read again. Null when no other token is named, or the message asks for more.
 */
export function amendedAsk(payload: Record<string, unknown>, message: string): ActionAsk | null {
  if (/[?？؟]/.test(message) || /\b(?:too|also|as well|another|plus|more)\b/i.test(message)) return null
  const { text, unclear } = withPlainAmounts(message)
  if (unclear || text.trim().split(/\s+/).length > 12) return null
  const refused = [...text.matchAll(REFUSED_TOKEN)].map((hit) => hit[1]!.toLowerCase()).filter((token) => ASK_AI_PRICE_SYMBOLS.has(token))
  const own = [payload.assetId, payload.from, payload.to].flatMap((value) => (typeof value === "string" ? [lastPart(value)] : []))
  const wanted = [...new Set(text.toLowerCase().split(/[^a-z0-9.]+/).map((word) => word.replace(/\.$/, "")).filter((word) => ASK_AI_PRICE_SYMBOLS.has(word) && !refused.includes(word) && !own.includes(word)))]
  const figures = [...text.matchAll(/(?<![\p{Script=Latin}\d.])(\d+(?:\.\d+)?)\s*(%|x(?![a-z]))?/giu)]
  if (wanted.length !== 1 || figures.length > 1 || figures[0]?.[2] || (figures[0] && !(Number(figures[0][1]) > 0))) return null
  // "5 ETH" alone is not a change of the card; "no, 5 ETH", "make it 5 ETH" and "5 ETH, not USDC" are.
  if (!refused.length && !/\binstead\b|^(?:no[\s,]+|actually[\s,]+|sorry[\s,]+|yes[\s,]+(?:but[\s,]+)?)?(?:make it|change it to|use|i meant|i said)\b|^(?:no|actually)[\s,]/i.test(text.trim())) return null
  const token = wanted[0]!
  // An amount carries over only between dollar tokens: 100 USDC is never read as 100 ETH.
  const dollars = (symbol: string | undefined) => symbol !== undefined && /^(?:usdc|usdt|gho|dai|usds)$/.test(symbol)
  const kept = typeof payload.amount === "string" && dollars(token) && dollars(own[0]) ? payload.amount : undefined
  const amount = figures[0]?.[1] ?? kept
  const amountPart = amount ? { amount } : {}
  if (payload.type === "swap") {
    const [from, to] = own as [string, string]
    if (refused.includes(from)) return { type: "swap", from: token, to, ...amountPart }
    return refused.includes(to) ? { type: "swap", from, to: token, ...(typeof payload.amount === "string" || amount ? { amount: figures[0]?.[1] ?? (payload.amount as string) } : {}) } : null
  }
  const kind = payload.kind
  if (payload.product === "lend" && (kind === "deposit" || kind === "withdraw")) return { type: "action", product: "lend", kind, symbol: token, ...amountPart }
  if (payload.product === "umbrella" && kind === "stake") return { type: "action", product: "umbrella", kind, symbol: token, ...amountPart }
  if (payload.product === "borrow" && (kind === "borrow" || kind === "repay")) {
    const lp = typeof payload.label === "string" ? pairWritten(payload.label) : undefined
    return { type: "action", product: "borrow", kind, symbol: token, named: [token], ...amountPart, ...(lp ? { lp } : {}) }
  }
  return null
}

/** What an answer says beside its card (QA, Sandbox): the Avana fee, an LP pledged whole, and what blocks the card. */
export type ActionCardFacts = {
  /** The Avana fee's rate, as the card's fee tooltip states it ("0.10%"); absent for an action that pays none. */
  avanaFeeRate?: string
  /** The Avana fee in dollars, when the dollar value of what it is charged on is known here. */
  avanaFeeUsd?: number
  /** What a Loop card's fee is charged on, in words; the amount for every other card. */
  feeBase?: "debt it adds" | "debt it repays"
  /** The LP the card pledges: an LP is pledged whole ("Borrow 100 USDC" pledged a $7,351 LP and the reply never said). */
  pledgesWholeLp?: { pair: string; valueUsd: number }
  /** What a Loop card does to the loop, as the card reads it: the debt it adds or repays, and where that leaves it. */
  loop?: {
    leverage: number
    equityUsd: number
    debtAddedUsd?: number
    debtRepaidUsd?: number
    debtAfterUsd: number
    debtToken?: string
    /** The debt added or repaid, and the debt after, in the debt token as the card states them ("1,595.22 USDT"). */
    debtChange?: string
    debtAfter?: string
    healthFactorBefore?: number
    healthFactorAfter?: number
    /** The multiple asked is over the market's: the card stops at this one. */
    cappedAtMax?: true
  }
  /** What the card shows in place of its button ("Insufficient GHO"): it cannot run until that is fixed. */
  blockers: string[]
}

type CardLike = { type: "action" | "swap"; product?: string; kind?: string; assetId?: string; from?: string; amount?: string; marketId?: string; leverage?: string }

/** The Avana fee action of a card (webapp lib/fees/front-end-fee.ts feeActionForKind); none for a cooldown. */
const FEE_ACTIONS_BY_CARD: Readonly<Record<string, FeeAction>> = {
  swap: "swap",
  "lend:deposit": "supply",
  "lend:withdraw": "withdraw",
  "borrow:borrow": "borrow",
  "borrow:repay": "repay",
  "borrow:supply": "pledge",
  "borrow:remove": "withdrawCollateral",
  "borrow:claim": "claimFees",
  "loop:loop": "loop",
  "loop:deleverage": "deleverage",
  "loop:close": "close",
  "umbrella:stake": "stake",
  "umbrella:unstake": "unstake",
  "umbrella:claim": "claimRewards",
}

/** Dollar stablecoins: a card amount in them is its dollar value. */
const DOLLAR_TOKENS = new Set(["usdc", "usdt", "gho", "dai", "usds"])

const tokenOf = (id: string | undefined) => (id ? (id.split(/[:/_-]/).pop() ?? id).toLowerCase() : undefined)

/** What the wallet holds of a token, by the rows the asker's tab sent. */
const heldOf = (symbol: string, snapshot: SandboxSnapshot) =>
  snapshot.wallet.filter((row) => sameSymbol(row.symbol, symbol)).reduce((sum, row) => sum + (Number.isFinite(row.amount) ? row.amount : 0), 0)

/** A token's dollar price: $1 for a dollar stablecoin, else the wallet row's value over its amount. */
function priceOf(symbol: string | undefined, snapshot: SandboxSnapshot | null): number | null {
  if (!symbol) return null
  // Its own price first, as the card has it: 25 USDC at $1 rounded the fee to $0.03 where the card said $0.02.
  return (snapshot && snapshotPriceUsd(snapshot, symbol)) ?? (DOLLAR_TOKENS.has(symbol) ? 1 : null)
}

const twoDecimals = (value: number) => Math.round(value * 100) / 100

/**
 * What a Loop, Deleverage or Close card does, by the card's own arithmetic (webapp lib/sandbox-mode/loop-adapter.ts):
 * the debt it leaves is the equity times one less than the multiple, and the Avana fee is charged on the debt added or
 * repaid. The reply charged it on the dollars put in, and said nothing of the debt: "$0.80 fee" beside a card taking
 * $11.46 on 11,457.94 GHO of new debt (24 Dec re-audit). Null when the multiple or the loop is not known here.
 */
function loopCardEffect(proposal: CardLike, snapshot: SandboxSnapshot | null, amountUsd: number | null): { loop: NonNullable<ActionCardFacts["loop"]>; basisUsd: number } | null {
  if (!snapshot || !proposal.marketId || unread(snapshot, "loop")) return null
  const held = snapshot.loops.find((row) => row.marketId === proposal.marketId && row.collateralUsd > 0)
  const market = snapshot.markets?.find((row) => row.kind === "loop" && row.slug === proposal.marketId)
  if (!held && proposal.kind !== "loop") return null
  const collateralBefore = held?.collateralUsd ?? 0
  const debtBefore = held?.debtUsd ?? 0
  const equity = Math.max(0, collateralBefore - debtBefore) + (proposal.kind === "loop" ? (amountUsd ?? 0) : 0)
  const asked = proposal.kind === "close" ? 1 : proposal.leverage ? Number(proposal.leverage) : held && proposal.kind === "loop" ? (held.leverage ?? collateralBefore / Math.max(1e-9, collateralBefore - debtBefore)) : null
  if (!(equity > 0) || asked === null || !(asked >= 1)) return null
  const max = market?.maxLeverage
  const leverage = max ? Math.min(asked, max) : asked
  // A Sandbox loop's swaps lose a little of what they borrow (webapp sandbox multiply-engine calculatePriceImpact), so
  // the card's debt is a little under the plain figure: $1,593.62 on $800 at 3x, not $1,600.
  const liquidityImpact = market?.availableUsd ? Math.min(0.01, (equity / market.availableUsd) * 0.002) : 0
  const impact = snapshot.source === "wallet" || proposal.kind === "close" ? 0 : 0.001 + (leverage - 1) * 0.0005 + liquidityImpact
  const plainChange = equity * (leverage - 1) - debtBefore
  // Raising a held loop re-runs its whole borrow through that loss, as the engine's card counts it ($0.22, not $0.23).
  const change = plainChange > 0 ? Math.max(0, (equity * (leverage - 1)) / (1 + impact * (leverage - 1)) - debtBefore) : plainChange
  const debtAfter = debtBefore + change
  // What the borrow buys is that much less than the debt, so the collateral, and the health factor, are a little lower.
  const collateralAfter = equity + debtAfter * (change > 0 ? 1 - impact : 1)
  // The liquidation threshold: the market's, else the one the held loop's own health factor implies.
  const threshold = market?.liquidationThresholdPct ? market.liquidationThresholdPct / 100 : held?.healthFactor && collateralBefore > 0 ? (held.healthFactor * debtBefore) / collateralBefore : null
  const debtToken = held?.debtSymbol ?? pairSymbols(market?.name ?? "")[1]?.toUpperCase()
  return {
    basisUsd: Math.max(0, proposal.kind === "loop" ? change : -change),
    loop: {
      leverage: twoDecimals(leverage),
      equityUsd: twoDecimals(equity),
      ...(change > 0.005 ? { debtAddedUsd: twoDecimals(change) } : change < -0.005 ? { debtRepaidUsd: twoDecimals(-change) } : {}),
      debtAfterUsd: twoDecimals(debtAfter),
      ...(debtToken ? { debtToken } : {}),
      ...(debtToken && Math.abs(change) > 0.005 ? { debtChange: owedInToken(snapshot, debtToken, Math.abs(change), market?.debtPriceUsd).owed } : {}),
      ...(debtToken && debtAfter > 0.005 ? { debtAfter: owedInToken(snapshot, debtToken, debtAfter, market?.debtPriceUsd).owed } : {}),
      ...(held?.healthFactor !== undefined ? { healthFactorBefore: twoDecimals(held.healthFactor) } : {}),
      ...(threshold && debtAfter > 0 ? { healthFactorAfter: twoDecimals((collateralAfter * threshold) / debtAfter) } : {}),
      ...(asked > leverage + 1e-9 ? { cappedAtMax: true as const } : {}),
    },
  }
}

/**
 * A Loop card with dollars to put in and no multiple named opens at one: the held loop's own, or the one a new loop's
 * card opens at. A card on a held loop waited for its slider ("Adjust leverage") while the reply said a yes runs it,
 * and a new loop's reply had no debt, health factor or fee to give (24 Dec recheck).
 */
export function withLoopLeverage<T extends CardLike>(proposal: T, snapshot: SandboxSnapshot | null): T {
  if (proposal.product !== "loop" || proposal.kind !== "loop" || proposal.leverage || !proposal.amount || !snapshot || unread(snapshot, "loop")) return proposal
  const held = snapshot.loops.find((row) => row.marketId === proposal.marketId && row.collateralUsd > row.debtUsd)
  const market = snapshot.markets?.find((row) => row.kind === "loop" && row.slug === proposal.marketId)
  const opening = held ? held.collateralUsd / (held.collateralUsd - held.debtUsd) : market?.openingLeverage
  if (!opening || !(opening > 1)) return proposal
  // Rounded up on a held loop: a hundredth under its own multiple would read as reducing it.
  const leverage = Math.min(held ? Math.ceil(opening * 100 - 1e-6) / 100 : opening, market?.maxLeverage ?? Infinity)
  return { ...proposal, leverage: String(Number(leverage.toFixed(2))) }
}

/** Whether a card still waits for its amount: closing a loop, collecting fees and a loop's new multiple need none. */
export function cardNeedsAmount(proposal: CardLike): boolean {
  if (proposal.amount) return false
  if (proposal.type === "swap" || proposal.product === "lend") return true
  if (proposal.product === "borrow") return proposal.kind === "borrow" || proposal.kind === "repay"
  if (proposal.product === "umbrella") return proposal.kind === "stake" || proposal.kind === "unstake"
  return proposal.kind === "deleverage" && !proposal.leverage
}

/** The fee in dollars on a dollar amount, through the same quoteFee the card's fee row uses (rounded down). */
function feeUsd(rules: FeeRules, action: FeeAction, amountUsd: number): { usd: number; bps: number } {
  const units = BigInt(Math.floor(amountUsd * 1e6))
  const gas = { gasUnits: 0n, baseFeeWei: 0n, priorityFeeWei: 0n, l1FeeWei: 0n, nativeUsd8: 0n }
  const quote = quoteFee(rules, {
    action,
    basis: LP_VALUE_ACTIONS.has(action)
      ? { kind: "lpValue", valueUsd8: units * 100n, decimals: 6, priceUsd8: 100_000_000n }
      : { kind: "amount", amount: units, decimals: 6, priceUsd8: 100_000_000n },
    gas,
  })
  return { usd: Number(quote.feeAmount) / 1e6, bps: quote.feeBps }
}

const ratePct = (bps: number) => `${(bps / 100).toFixed(Number.isInteger(bps) ? 2 : 3)}%`

/**
 * The fee and the blockers of a card, from the same figures the card reads: the fee rules (Convex feeConfig, the
 * defaults when unread) and the asker's wallet rows. `lp` is the LP the card pledges, when it pledges one.
 */
export function actionCardFacts(
  proposal: CardLike,
  snapshot: SandboxSnapshot | null,
  rules: FeeRules = DEFAULT_FEE_RULES,
  lp?: { pair: string; valueUsd: number },
): ActionCardFacts {
  const facts: ActionCardFacts = { blockers: [] }
  const action = FEE_ACTIONS_BY_CARD[proposal.type === "swap" ? "swap" : `${proposal.product}:${proposal.kind}`]
  const symbol = tokenOf(proposal.type === "swap" ? proposal.from : proposal.assetId)
  const amount = proposal.amount && Number(proposal.amount) > 0 ? Number(proposal.amount) : null
  if (lp && lp.valueUsd > 0) facts.pledgesWholeLp = { pair: lp.pair, valueUsd: Math.round(lp.valueUsd * 100) / 100 }
  if (action) {
    const effect = proposal.product === "loop" ? loopCardEffect(proposal, snapshot, amount) : null
    if (effect) facts.loop = effect.loop
    if (proposal.product === "loop") facts.feeBase = proposal.kind === "loop" ? "debt it adds" : "debt it repays"
    // A Pledge card's amount is the LP's value; a Loop card pays on the debt it adds or repays.
    const amountUsd =
      proposal.product === "loop" ? (effect?.basisUsd ?? null) : amount == null ? null : action === "pledge" ? amount : (priceOf(symbol, snapshot) ?? NaN) * amount
    const charged = amountUsd != null && Number.isFinite(amountUsd) ? feeUsd(rules, action, amountUsd) : null
    // "Borrow 100 USDC" on an LP not yet pledged pays the pledge's fee on the LP's value too: $7.35 + $0.10 (QA).
    const pledge = lp && action === "borrow" && lp.valueUsd > 0 ? feeUsd(rules, "pledge", lp.valueUsd) : null
    const bps = feeUsd(rules, action, 1).bps
    if (bps > 0) facts.avanaFeeRate = ratePct(bps)
    if (charged && charged.bps + (pledge?.bps ?? 0) > 0) {
      const fee = charged.usd + (pledge?.usd ?? 0)
      // Under a cent stays as it is: the card reads "<$0.01" there.
      facts.avanaFeeUsd = fee < 0.01 ? fee : Math.round(fee * 100) / 100
    }
  }
  // What the card refuses: an amount over what the wallet holds of the token it pays in.
  const paysFromWallet = proposal.type === "swap" || ["lend:deposit", "umbrella:stake", "borrow:repay"].includes(`${proposal.product}:${proposal.kind}`)
  if (snapshot && symbol && amount != null && paysFromWallet && !unread(snapshot, "wallet")) {
    const held = heldOf(symbol, snapshot)
    if (held < amount)
      facts.blockers.push(`Insufficient ${symbol.toUpperCase()}: the wallet holds ${Math.floor(held * 100) / 100} ${symbol.toUpperCase()}, the card asks ${amount}`)
  }
  // An unstake waits for its cooldown, whatever the amount: the reply asked how much while three days were left.
  if (snapshot && proposal.product === "umbrella" && proposal.kind === "unstake" && !unread(snapshot, "umbrella")) {
    const stake = (snapshot.umbrella ?? []).find((row) => row.amount > 0 && sameSymbol(row.symbol, symbol))
    const left = stake && cooldownLeft(stake, snapshot.asOf).cooldownLeft
    if (left) facts.blockers.push(`Cooldown running: ${left} left before ${stake.symbol} can be unstaked`)
  }
  // A Loop's collateral comes from the wallet too, in the pair's first token.
  if (snapshot && proposal.product === "loop" && proposal.kind === "loop" && proposal.marketId && !unread(snapshot, "wallet")) {
    const held = snapshot.loops.find((row) => row.marketId === proposal.marketId)
    const collateral = pairSymbols(held?.pair ?? snapshot.markets?.find((row) => row.kind === "loop" && row.slug === proposal.marketId)?.name ?? "")[0]
    if (collateral) {
      const heldUsd = snapshot.wallet.filter((row) => sameSymbol(row.symbol, collateral)).reduce((sum, row) => sum + (Number.isFinite(row.valueUsd) ? row.valueUsd : 0), 0)
      if (amount != null && heldUsd + 0.01 < amount)
        facts.blockers.push(`Insufficient ${collateral.toUpperCase()}: the wallet holds $${heldUsd.toFixed(2)} of ${collateral.toUpperCase()}, the card puts in $${amount}`)
      else if (amount == null && !held && heldUsd < 0.01) facts.blockers.push(`Insufficient ${collateral.toUpperCase()}: the wallet holds no ${collateral.toUpperCase()} to put in`)
    }
  }
  return facts
}

/** The sentences of a card's reply that state its fee, an LP pledged whole, its blockers and how it is confirmed. */
export function actionCardGuidance(facts: ActionCardFacts, sandbox: boolean, waits?: { unclear: boolean } | false): string {
  // A card that cannot run is not asked how much: what stops it comes first.
  if (waits && facts.blockers.some((blocker) => blocker.startsWith("Cooldown")))
    return `The card cannot run yet (${facts.blockers.join("; ")}): say so plainly, with the time left. Do not ask for an amount, and never say that a yes runs it.`
  // An empty card: the reply said "set to deposit 10,000.00 USDC, say yes and it runs" over one with no amount.
  if (waits)
    return waits.unclear
      ? "The card's amount is EMPTY: the amount they wrote can be read two ways (10.000 is ten thousand to some and ten to others), so it was not filled in. Give no amount, no fee and no result. Ask which of the two they mean, writing both out in full with the token. Never say a yes runs it."
      : "The card's amount is EMPTY. Give no amount and no fee. Ask in one short question how much; they can also enter it on the card. Never say a yes runs it."
  const usd = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const feeBase = facts.feeBase ?? ""
  return [
    facts.pledgesWholeLp
      ? `Say that the card pledges their whole ${facts.pledgesWholeLp.pair} LP (${usd(facts.pledgesWholeLp.valueUsd)}) as collateral: an LP is pledged whole, never a part of it.`
      : "",
    facts.loop && !(facts.loop.debtAfterUsd > 0) && facts.loop.debtRepaidUsd
      ? `It repays ${facts.loop.debtChange ? `${facts.loop.debtChange} (${usd(facts.loop.debtRepaidUsd)})` : usd(facts.loop.debtRepaidUsd)}, all the loop owes, and returns the rest of the collateral. Say so in one sentence.`
      : facts.loop
      ? [
          `It ends at ${facts.loop.leverage}x${facts.loop.cappedAtMax ? ", this market's highest, below what they asked: say so" : ""}, with about ${facts.loop.debtAfter ? `${facts.loop.debtAfter} (${usd(facts.loop.debtAfterUsd)})` : `${usd(facts.loop.debtAfterUsd)}${facts.loop.debtToken ? ` of ${facts.loop.debtToken}` : ""}`} of debt in all`,
          facts.loop.debtAddedUsd ? `, ${facts.loop.debtChange ?? usd(facts.loop.debtAddedUsd)} of it new` : facts.loop.debtRepaidUsd ? `, after repaying ${facts.loop.debtChange ? `${facts.loop.debtChange} (${usd(facts.loop.debtRepaidUsd)})` : usd(facts.loop.debtRepaidUsd)}` : "",
          facts.loop.healthFactorAfter
            ? `, and a health factor of about ${facts.loop.healthFactorAfter}${facts.loop.healthFactorBefore ? ` (now ${facts.loop.healthFactorBefore})` : ""}`
            : "",
          ". Say these figures in one sentence, with \"about\".",
        ].join("")
      : "",
    facts.avanaFeeUsd != null
      ? `Give the Avana fee: ${facts.avanaFeeUsd > 0 && facts.avanaFeeUsd < 0.01 ? "under $0.01" : `${facts.loop ? "about " : ""}${usd(facts.avanaFeeUsd)}`}${facts.avanaFeeRate ? ` (${facts.avanaFeeRate}${feeBase ? ` of the ${feeBase}` : ""})` : ""}.`
      : facts.avanaFeeRate
        ? `Give the Avana fee's rate: ${facts.avanaFeeRate} of the ${feeBase || "amount"}, which the card shows in dollars.`
        : "",
    facts.blockers.length
      ? `The card cannot run yet (${facts.blockers.join("; ")}): say so plainly, in these words, and what fixes it. Never say that a yes runs it.`
      : sandbox
        ? "End by telling them, in their language: \"Once it looks right, say or type yes and it runs.\" It is the Sandbox: simulated, no wallet, so never mention a wallet or say a wallet confirms it."
        : "End by telling them, in their language: \"Once it looks right, say yes and your wallet asks you to confirm.\" Say nothing else about confirming.",
  ]
    .filter(Boolean)
    .join(" ")
}
