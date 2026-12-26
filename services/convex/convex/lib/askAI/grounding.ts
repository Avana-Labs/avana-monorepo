// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI never makes a figure up: every number in an answer has to come from what the turn read (the wallet, the markets, the docs) or from the question itself.

type Kind = "usd" | "pct" | "bps" | "times" | "plain"

export type AnswerNumber = {
  text: string
  value: number
  /** One unit of its last written digit: 0.01 for "$1,979.71", 100 for "$216.3K". A figure may be rounded this far. */
  unit: number
  kind: Kind
}

const SCALE: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 }
// A number not glued to a word ("v3", "USDC2"), with an optional $ before and K/M/B, %, bps or x after.
const NUMBER = /(?<![\w.,])(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(bps|%)|([kmb])\b|(x)\b)?(?![\w]|\.\d)/gi
const NOT_FIGURES = [
  /\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g,
  /\b\d{1,2}:\d{2}(?::\d{2})?\s?(?:am|pm)?\b/gi,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b/gi,
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?\b/gi,
  /^\s*\d{1,2}[.)]\s/gm,
  /\b0x[0-9a-f]+\b/gi,
]

/** A figure written the French or German way, as answers in those languages are ("214 974,92 ARB" read as "214" and "974", both flagged): a space (or a narrow no-break space) or a dot between thousands, a comma before the decimals ("13,69", "214 974,92", "214.974,92", "17,85 %", "145 330,46 $"). */
const LOCALE_NUMBER =
  /(?<![\w.,])(\$\s?)?(\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?:,\d+)?|\d{1,3}(?:\.\d{3})+,\d+|\d+,\d{1,2}(?!\d))(?:[ \u00A0\u202F]?(%|\$|€))?(?![\w,]|\.\d)/g

export function numbersIn(text: string): AnswerNumber[] {
  const found: AnswerNumber[] = []
  // French and German figures first, then blanked so the English reading below never splits them.
  const english = NOT_FIGURES.reduce((rest, pattern) => rest.replace(pattern, " "), text).replace(
    LOCALE_NUMBER,
    (written: string, dollar: string | undefined, digits: string, after: string | undefined) => {
      const [whole, fraction = ""] = digits.replace(/[ \u00A0\u202F.]/g, "").split(",")
      const value = Number(`${whole}${fraction ? `.${fraction}` : ""}`)
      if (Number.isFinite(value))
        found.push({
          text: written.trim(),
          value,
          unit: 10 ** -fraction.length,
          kind: dollar || after === "$" || after === "€" ? "usd" : after === "%" ? "pct" : "plain",
        })
      return " ".repeat(written.length)
    },
  )
  const clean = english
  for (const match of clean.matchAll(NUMBER)) {
    const [written, dollar, whole, fraction = "", unitWord, scaleLetter, times] = match
    const scale = scaleLetter ? SCALE[scaleLetter.toLowerCase()]! : 1
    const value = Number(`${whole!.replace(/,/g, "")}${fraction}`) * scale
    if (!Number.isFinite(value)) continue
    const kind: Kind = dollar ? "usd" : unitWord === "%" ? "pct" : unitWord ? "bps" : times ? "times" : "plain"
    found.push({ text: written.trim(), value, unit: 10 ** -(fraction.length ? fraction.length - 1 : 0) * scale, kind })
  }
  return found
}

function totalsByToken(rows: readonly unknown[]): number[] {
  const totals = new Map<string, { sum: number; rows: number }>()
  const add = (key: string, value: number) => {
    const total = totals.get(key) ?? { sum: 0, rows: 0 }
    totals.set(key, { sum: total.sum + value, rows: total.rows + 1 })
  }
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue
    const record = row as Record<string, unknown>
    const token = [record.debtSymbol, record.symbol, record.token].find((value) => typeof value === "string")
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "number" && Number.isFinite(value) && token) add(`${token} ${key}`, value)
      const written = typeof value === "string" ? /^([\d,]+(?:\.\d+)?) ([A-Za-z][A-Za-z0-9.]{1,11})$/.exec(value) : null
      if (written) add(`${written[2]} ${key} written`, Number(written[1]!.replace(/,/g, "")))
    }
  }
  return [...totals.values()].filter((total) => total.rows > 1).map((total) => Math.abs(total.sum))
}

function factsOf(source: unknown, into: number[] = [], depth = 0): number[] {
  if (typeof source === "number") {
    if (Number.isFinite(source)) into.push(Math.abs(source))
  } else if (typeof source === "string") {
    if (/^-?\d+(\.\d+)?$/.test(source)) into.push(Math.abs(Number(source)))
    else for (const figure of numbersIn(source)) into.push(figure.value)
  } else if (source && typeof source === "object" && depth < 12) {
    const values = Array.isArray(source) ? source : Object.values(source)
    for (const value of values) factsOf(value, into, depth + 1)
    if (!Array.isArray(source)) {
      const entries = Object.entries(source).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
      const premiums = entries.filter(([key]) => /premium/i.test(key))
      for (const [key, rate] of entries)
        if (!/premium/i.test(key) && /apy|apr|rate|pct/i.test(key)) for (const [, premium] of premiums) into.push(Math.abs(rate + premium))
    }
    if (Array.isArray(source)) {
      const totals = new Map<string, number>()
      for (const row of source)
        if (row && typeof row === "object" && !Array.isArray(row))
          for (const [key, value] of Object.entries(row)) if (typeof value === "number" && Number.isFinite(value)) totals.set(key, (totals.get(key) ?? 0) + value)
      if (source.length > 1) into.push(...[...totals.values()].map(Math.abs))
      into.push(...totalsByToken(source))
    }
  }
  return into
}

const isCount = (figure: AnswerNumber) => figure.kind === "plain" && Number.isInteger(figure.value) && figure.value <= 12

const near = (figure: AnswerNumber, fact: number) => Math.abs(fact - figure.value) <= figure.unit * 1.0001

/** The app's own health limits, written on every borrow: Max stops at 1.10, liquidation is at 1.00. */
const HEALTH_LIMITS = [1.1, 1]
const isHealthLimit = (figure: AnswerNumber) => figure.kind === "plain" && HEALTH_LIMITS.includes(figure.value)

/** `figure` is a fact, a fact in its other unit (0.0756 as 7.56%, 0.1% as 10 bps), or one step of arithmetic on two facts. */
function grounded(figure: AnswerNumber, facts: readonly number[]): boolean {
  const scales = figure.kind === "pct" ? [1, 100, 0.01] : figure.kind === "bps" ? [1, 100, 10_000] : [1]
  if (facts.some((fact) => scales.some((scale) => near(figure, fact * scale)))) return true
  // What one step of arithmetic on two facts gives: a total or a gap in dollars or tokens, a share in percent, a multiple.
  const precise = figure.value / figure.unit >= 1_000
  if (!precise || facts.length > 1_500) return false
  for (let i = 0; i < facts.length; i += 1) {
    const a = facts[i]!
    for (let j = 0; j < facts.length; j += 1) {
      if (i === j) continue
      const b = facts[j]!
      if (figure.kind === "pct" || figure.kind === "times") {
        if (b > 0 && near(figure, (a / b) * (figure.kind === "pct" ? 100 : 1))) return true
      } else if (near(figure, a + b) || near(figure, a - b) || near(figure, (a * b) / 100)) return true
    }
  }
  return false
}

/** The numbers `computed` pairs up, the answer's own first: with more, a match by chance proves nothing. */
const MAX_OPERANDS = 200

const PERIODS = [12, 52, 365]

/** `figure` is Ask AI's own arithmetic on figures it already stands on (`operands`: the question's numbers and the answer's grounded figures): a sum, a gap, a product, a share, a rate applied ("100 GHO at 5.05% is 105.05"), or one of them in another unit (a percent as a ratio, a year as months). */
function computed(figure: AnswerNumber, operands: readonly number[]): boolean {
  // A price at a move ("$643.99 at \u221259.82%"): both rounded as written, so the match allows for the percent's own rounding.
  for (const a of operands)
    for (const b of operands)
      if (b > 0 && b < 100 && a > b && [a * (1 - b / 100), a * (1 + b / 100)].some((price) => Math.abs(price - figure.value) <= figure.unit + a * 0.00006)) return figure.kind === "usd"
  // Each result is tried as it is made: kept in a list, a question with a thousand numbers used all the memory there is.
  const is = (result: number) => Number.isFinite(result) && near(figure, Math.abs(result))
  for (const a of operands) {
    if (is(a * 100) || is(a / 100) || PERIODS.some((period) => is(a * period) || is(a / period))) return true
    for (const b of operands) {
      if (a === b) continue
      if (is(a + b) || is(a - b) || is(a * b) || is((a * b) / 100) || is(a * (1 + b / 100)) || is(a * (1 - b / 100))) return true
      if (b !== 0 && (is(a / b) || is((a / b) * 100))) return true
      if (PERIODS.some((period) => is((a * b) / 100 / period))) return true
    }
  }
  return false
}

const ACTION = String.raw`(?:borrow|repay|deposit|add|supply|withdraw|swap|stake|lend|put\s+in)`
const HYPOTHETICAL_CUE = /\b(?:if|say|suppose|imagine|for example|for instance|e\.g\.)(?=\W)/i
const ACTION_AMOUNT = new RegExp(String.raw`\b${ACTION}(?:ing|ping)?\s+(?:another\s+|an?\s+(?:extra|further)\s+|extra\s+|more\s+)?(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(?!\d|[.,]\d)`, "gi")
const GERUND_START = new RegExp(String.raw`^\s*(?:[*_]+\s*)?${ACTION}(?:ing|ping)\b`, "i")

/**
 * A round amount picked as an example ("If you borrow 50 GHO, it would be 1.59", "Borrowing 100 USDC would…"): a
 * what-if, not a figure read from the wallet. Only an amount after the cue: "You can borrow 500 GHO; if ETH falls…"
 * states a fact.
 */
export function exampleAmounts(answer: string): Set<string> {
  const found = new Set<string>()
  for (const sentence of answer.split(/(?<=[.!?])\s+|\n+/)) {
    const cue = sentence.search(HYPOTHETICAL_CUE)
    const from = cue >= 0 ? cue : GERUND_START.test(sentence) && /\bwould\b/i.test(sentence) ? 0 : -1
    if (from < 0) continue
    for (const match of sentence.matchAll(ACTION_AMOUNT)) {
      if (match.index < from) continue
      const digits = match[2]!.replace(/,/g, "")
      if (Number(digits) > 0 && digits.replace(/0+$/, "").length <= 2) found.add(`${match[1] ? "$" : ""}${match[2]}`)
    }
  }
  return found
}

const sameToken = (symbol: string) => symbol.toUpperCase().replace(/^W(ETH|BTC)$/, "$1")

/** Each token's dollar price the turn read (a row with a symbol and a priceUsd), by symbol; WETH stands for ETH. */
function pricesOf(source: unknown, into = new Map<string, number[]>(), depth = 0): Map<string, number[]> {
  if (!source || typeof source !== "object" || depth >= 12) return into
  if (!Array.isArray(source)) {
    const record = source as Record<string, unknown>
    const price = record.priceUsd
    if (typeof record.symbol === "string" && typeof price === "number" && Number.isFinite(price) && price > 0) {
      const key = sameToken(record.symbol)
      into.set(key, [...(into.get(key) ?? []), price])
    }
  }
  for (const value of Array.isArray(source) ? source : Object.values(source)) pricesOf(value, into, depth + 1)
  return into
}

/** A token amount the answer writes ("about 5.39 ETH") that is a dollar figure it read at that token's price it read. */
function tokenAmountOfRead(figure: AnswerNumber, answer: string, facts: readonly number[], prices: ReadonlyMap<string, number[]>): boolean {
  if (figure.kind !== "plain" || prices.size === 0) return false
  const escaped = figure.text.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`)
  for (const match of answer.matchAll(new RegExp(`(?<![\\w.,])${escaped}\\s+([A-Za-z][A-Za-z0-9.]{1,11})\\b`, "g"))) {
    for (const price of prices.get(sameToken(match[1]!)) ?? []) if (facts.some((fact) => near(figure, fact / price))) return true
  }
  return false
}

/** `read` is everything the model was given (tool results, the prefetched data, the docs passages); the question's own numbers count as read, and so does arithmetic on figures already grounded (`computed`). */
export function ungroundedNumbers(answer: string, read: unknown, prompt = ""): string[] {
  const written = numbersIn(answer)
  const examples = exampleAmounts(answer)
  const figures = written.filter((figure) => !isCount(figure) && !examples.has(figure.text.replace(/^\$\s+/, "$")))
  if (figures.length === 0) return []
  const facts = [...new Set(factsOf([read, prompt]))]
  let open = figures.filter((figure) => !isHealthLimit(figure) && !grounded(figure, facts))
  if (open.length === 0) return []
  const prices = pricesOf([read, prompt])
  open = open.filter((figure) => !tokenAmountOfRead(figure, answer, facts, prices))
  if (open.length === 0) return []
  // Grounded figures join the operands one round at a time, so a sum of a sum still counts (4.06 + 0.99 → 5.05 → 105.05).
  const operands = new Set([...written.filter((figure) => !open.includes(figure)), ...numbersIn(prompt)].map((figure) => figure.value))
  for (let round = 0; round < 3 && open.length; round += 1) {
    const known = [...operands].slice(0, MAX_OPERANDS)
    const found = open.filter((figure) => computed(figure, known))
    if (found.length === 0) break
    for (const figure of found) operands.add(figure.value)
    open = open.filter((figure) => !found.includes(figure))
  }
  return [...new Set(open.map((figure) => figure.text))]
}
