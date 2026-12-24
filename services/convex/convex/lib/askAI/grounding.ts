// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI never makes a figure up: every number in an answer has to come from what the turn read (the wallet, the
// markets, the docs) or from the question itself. This finds the ones that do not.

type Kind = "usd" | "pct" | "bps" | "times" | "plain"

export type AnswerNumber = {
  /** As written in the answer: "$1,979.71", "7.56%", "2x". */
  text: string
  value: number
  /** One unit of its last written digit: 0.01 for "$1,979.71", 100 for "$216.3K". A figure may be rounded this far. */
  unit: number
  kind: Kind
}

const SCALE: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 }
// A number not glued to a word ("v3", "USDC2"), with an optional $ before and K/M/B, %, bps or x after.
const NUMBER = /(?<![\w.,])(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(bps|%)|([kmb])\b|(x)\b)?(?![\w]|\.\d)/gi
// Dates, times and list numbers are not figures.
const NOT_FIGURES = [
  /\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g,
  /\b\d{1,2}:\d{2}(?::\d{2})?\s?(?:am|pm)?\b/gi,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b/gi,
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?\b/gi,
  /^\s*\d{1,2}[.)]\s/gm,
  /\b0x[0-9a-f]+\b/gi,
]

/**
 * A figure written the French or German way, as answers in those languages are (live check 23 Dec: "214 974,92 ARB"
 * read as "214" and "974", both flagged): a space (or a narrow no-break space) or a dot between thousands, a comma
 * before the decimals ("13,69", "214 974,92", "214.974,92", "17,85 %", "145 330,46 $"). A comma before exactly three
 * digits stays English thousands ("1,979"); a dot alone stays an English decimal.
 */
const LOCALE_NUMBER =
  /(?<![\w.,])(\$\s?)?(\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?:,\d+)?|\d{1,3}(?:\.\d{3})+,\d+|\d+,\d{1,2}(?!\d))(?:[ \u00A0\u202F]?(%|\$|€))?(?![\w,]|\.\d)/g

/** The figures written in `text`. */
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

/** A list's totals per token: "your loops owe 36,021.75 GHO", three GHO rows among ten, their debts as "8,471.35 GHO". */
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

/** Every number in what the turn read: the values themselves and the figures written inside its texts. */
function factsOf(source: unknown, into: number[] = [], depth = 0): number[] {
  if (typeof source === "number") {
    if (Number.isFinite(source)) into.push(Math.abs(source))
  } else if (typeof source === "string") {
    // A numeric string is a value ("1979.71"); other text carries figures ("v3 · 0.05%", a docs passage).
    if (/^-?\d+(\.\d+)?$/.test(source)) into.push(Math.abs(Number(source)))
    else for (const figure of numbersIn(source)) into.push(figure.value)
  } else if (source && typeof source === "object" && depth < 12) {
    const values = Array.isArray(source) ? source : Object.values(source)
    for (const value of values) factsOf(value, into, depth + 1)
    // A row's rate with its risk premium on top ("4.06% APY (+0.99%)" is 5.05% in all; QA 24 Dec).
    if (!Array.isArray(source)) {
      const entries = Object.entries(source).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
      const premiums = entries.filter(([key]) => /premium/i.test(key))
      for (const [key, rate] of entries)
        if (!/premium/i.test(key) && /apy|apr|rate|pct/i.test(key)) for (const [, premium] of premiums) into.push(Math.abs(rate + premium))
    }
    // A list's column total ("three LPs worth $5,435 together").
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

/** Counting words need no source: "2 positions", "3 LPs", "step 1". */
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
  // Kept to figures of four digits or more: a shorter number matches too many pairs to prove anything.
  // Past a few thousand facts the pair check would cost seconds; the direct match above has run on all of them.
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

/** A year in months, weeks and days: "$60.60 a year, $5.05 a month". */
const PERIODS = [12, 52, 365]

/**
 * `figure` is Ask AI's own arithmetic on figures it already stands on (`operands`: the question's numbers and the
 * answer's grounded figures): a sum, a gap, a product, a share, a rate applied ("100 GHO at 5.05% is 105.05"), or one
 * of them in another unit (a percent as a ratio, a year as months). QA 24 Dec: "4.06% + 0.99% = 5.05%" and "105.05"
 * were flagged "Not found in your data". The operands are few, so an invented figure still finds no match.
 */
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

/**
 * The figures in `answer` that nothing the turn read accounts for, as written. `read` is everything the model was
 * given (tool results, the prefetched data, the docs passages); the question's own numbers count as read, and so does
 * arithmetic on figures already grounded (`computed`).
 */
export function ungroundedNumbers(answer: string, read: unknown, prompt = ""): string[] {
  const written = numbersIn(answer)
  const figures = written.filter((figure) => !isCount(figure))
  if (figures.length === 0) return []
  const facts = [...new Set(factsOf([read, prompt]))]
  let open = figures.filter((figure) => !isHealthLimit(figure) && !grounded(figure, facts))
  if (open.length === 0) return []
  // Grounded figures join the operands one round at a time, so a sum of a sum still counts (4.06 + 0.99 → 5.05 →
  // 105.05). Counts join too ("over 3 months"); figures nothing grounds never do.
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
