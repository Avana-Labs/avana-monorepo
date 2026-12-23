import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { translate, TRANSLATIONS } from "@/app/lib/i18n/translations"
import type { SwapRestrictionReason } from "@/app/lib/swap-system/contracts"
import { swapButtonState, SWAP_RESTRICTION_STATUS } from "@/app/lib/swap-system/swap-labels"

/**
 * Status lines are two words, three at most (3 Dec 2026; empty-states spec, section 4). Every line lives in
 * `STATUS_LINES`, so this file checks the registry once and then scans the source for any place that shows a status
 * line without it: a `t("…")` key or a bare sentence written inline.
 */

const WEBAPP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
const LINES: string[] = Object.values(STATUS_LINES)
const REGISTERED = new Set(LINES)
const NON_EN = Object.keys(TRANSLATIONS).filter((lang) => lang !== "EN") as Array<keyof typeof TRANSLATIONS>

/** A placeholder such as `{symbol}` is one word: it stands for one token or one amount. */
// A "·" separator joins a label to its value and is not a word.
const wordCount = (line: string) =>
  line.trim().split(/\s+/).filter((word) => word && word !== "·").length

describe("the status-line registry", () => {
  it("keeps every line to three words at most", () => {
    const long = LINES.filter((line) => wordCount(line) > 3 || wordCount(line) === 0)
    expect(long, `Lines over three words:\n${long.join("\n")}`).toEqual([])
  })

  it("translates every line in all 13 locales", () => {
    // `t(STATUS_LINES.x)` is a dynamic key, so the key-parity test can't see these: check them here.
    const missing = LINES.flatMap((line) =>
      NON_EN.filter((lang) => translate(lang, line) === line).map((lang) => `"${line}" → English in ${lang}`),
    )
    expect(missing, missing.join("\n")).toEqual([])
  })

  it("holds each line once", () => {
    expect(new Set(LINES).size).toBe(LINES.length)
  })

  it("gives the Swap form's computed lines from the registry", () => {
    const reasons = Object.keys(SWAP_RESTRICTION_STATUS) as SwapRestrictionReason[]
    expect(reasons.length).toBeGreaterThan(10)
    for (const reason of reasons) expect(REGISTERED.has(SWAP_RESTRICTION_STATUS[reason])).toBe(true)
    // A pair no venue quotes is the one quote failure the button names; the others offer Try again.
    const noop = () => {}
    const unsupported = swapButtonState({
      swapsAvailable: true, hasInput: true, hasOutput: true, onSelectToken: noop, hasBalance: true, amountMissing: false,
      restriction: null, quoteState: "unsupported", quoteReady: false, priceImpactPct: 0, actionLabel: "Swap", onReview: noop,
      onRetry: noop,
    })
    expect(unsupported.kind).toBe("blocked")
    expect(unsupported.kind === "blocked" && REGISTERED.has(unsupported.reason)).toBe(true)
  })

  it("keeps the blocked button labels to three words too", () => {
    // A blocked action shows its reason on the button (blocked-ui.ts), so those labels follow the same limit.
    const source = readFileSync(path.join(WEBAPP, "app/lib/action-system/blocked-ui.ts"), "utf8")
    const labels = source
      .split("\n")
      .filter((line) => line.includes("label:"))
      .flatMap((line) => [...line.slice(line.indexOf("label:")).matchAll(/"([^"]+)"/g)].map((match) => match[1]!))
    expect(labels.length).toBeGreaterThan(20)
    const long = labels.filter((label) => wordCount(label) > 3)
    expect(long, `Blocked labels over three words:\n${long.join("\n")}`).toEqual([])
  })
})

// ---- Source scan -------------------------------------------------------------------------------------------------

/** Index just past the string literal that opens at `i` (quote, apostrophe or backtick, with `${…}` inside). */
function skipString(src: string, i: number): number {
  const quote = src[i]
  let j = i + 1
  while (j < src.length) {
    const ch = src[j]
    if (ch === "\\") {
      j += 2
      continue
    }
    if (quote === "`" && ch === "$" && src[j + 1] === "{") {
      let depth = 1
      j += 2
      while (j < src.length && depth > 0) {
        const c = src[j]
        if (c === '"' || c === "'" || c === "`") {
          j = skipString(src, j)
          continue
        }
        if (c === "{") depth += 1
        else if (c === "}") depth -= 1
        j += 1
      }
      continue
    }
    if (ch === quote) return j + 1
    j += 1
  }
  return j
}

/** Index of the end of the comment that opens at `i`: the newline of a line comment, past the close of a block. */
function skipComment(src: string, i: number): number {
  if (src[i + 1] === "/") {
    const end = src.indexOf("\n", i)
    return end === -1 ? src.length : end
  }
  const end = src.indexOf("*/", i + 2)
  return end === -1 ? src.length : end + 2
}

const isCommentStart = (src: string, i: number) => src[i] === "/" && (src[i + 1] === "/" || src[i + 1] === "*")

/** True when `index` sits in a comment: a block still open, or after `//` on its line (a URL's "://" is not one). */
function inComment(src: string, index: number): boolean {
  const before = src.slice(0, index)
  if (before.lastIndexOf("/*") > before.lastIndexOf("*/")) return true
  return /(^|[^:])\/\//.test(before.slice(before.lastIndexOf("\n") + 1))
}

/** Index of the next character that is neither space nor comment. */
function nextSignificant(src: string, i: number): number {
  let j = i
  while (j < src.length) {
    if (/\s/.test(src[j]!)) j += 1
    else if (isCommentStart(src, j)) j = skipComment(src, j)
    else break
  }
  return j
}

const ENDS_OPEN = /[?:=&|+\-*/(,.!<>]/
const STARTS_CONTINUED = /[?:.&|+\-*/=)\]}]/

/**
 * End of the expression that starts at `start`: a comma, semicolon or closing bracket at its own depth, or the end of
 * a line where neither that line ends nor the next begins with an operator (the code has no semicolons).
 */
function expressionEnd(src: string, start: number): number {
  let depth = 0
  let last = ""
  let i = start
  while (i < src.length) {
    const ch = src[i]!
    if (isCommentStart(src, i)) {
      i = skipComment(src, i)
      continue
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i)
      last = ch
      continue
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return i
      depth -= 1
    } else if (depth === 0 && (ch === "," || ch === ";")) return i
    else if (depth === 0 && ch === "\n" && last) {
      const next = src[nextSignificant(src, i + 1)] ?? ""
      if (!ENDS_OPEN.test(last) && !STARTS_CONTINUED.test(next)) return i
    }
    if (!/\s/.test(ch)) last = ch
    i += 1
  }
  return i
}

type Site = { file: string; line: number; kind: string; text: string; translatesItself: boolean }

/** Every place in one file that shows a status line, with the source of the value it shows. */
function sitesIn(file: string, src: string): Site[] {
  const sites: Site[] = []
  const lineOf = (index: number) => src.slice(0, index).split("\n").length
  const add = (kind: string, from: number, to: number, translatesItself = false) =>
    sites.push({ file, line: lineOf(from), kind, text: src.slice(from, to), translatesItself })

  // The line above the button: whatever <ActionStatusLine> wraps.
  for (const match of src.matchAll(/<ActionStatusLine\b[^>]*>([\s\S]*?)<\/ActionStatusLine>/g)) {
    add("<ActionStatusLine>", match.index! + match[0].indexOf(">") + 1, match.index! + match[0].lastIndexOf("<"))
  }
  // A next step's `status` (ActionNextStep): a field that is translated, or that sits next to the step's `action`.
  for (const match of src.matchAll(/\bstatus\s*:/g)) {
    // The word in a comment ("a form, not a status: only…") is not a field.
    if (inComment(src, match.index!)) continue
    const from = match.index! + match[0].length
    const to = expressionEnd(src, from)
    const text = src.slice(from, to)
    const nextKey = src.slice(nextSignificant(src, to + 1), nextSignificant(src, to + 1) + 8)
    if (/\bt\(|STATUS_LINES/.test(text) || (src[to] === "," && /^action\??\s*[:,]/.test(nextKey))) {
      add("status:", from, to)
    }
  }
  // Values named for a status line, an empty hint or an empty picker.
  for (const match of src.matchAll(/\bconst\s+(\w*(?:[sS]tatusLine|[eE]mptyHint|[eE]mptyLabel))\s*=(?!=)/g)) {
    const from = match.index! + match[0].length
    add(`const ${match[1]}`, from, expressionEnd(src, from))
  }
  // The hint under an amount card, and the empty list of a select step (which translates its own props).
  for (const match of src.matchAll(/\b(assetEmptyHint|emptyTitle|emptyDescription)\s*=(?!=)/g)) {
    const from = match.index! + match[0].length
    add(match[1]!, from, expressionEnd(src, from), match[1] !== "assetEmptyHint")
  }
  return sites
}

/** What is wrong with the text a site shows, if anything. */
function problemsIn(site: Site): string[] {
  const problems: string[] = []
  const src = site.text
  let jsxText = ""
  let depth = 0
  let i = 0
  const inJsx = site.kind === "<ActionStatusLine>"
  while (i < src.length) {
    const ch = src[i]!
    if (isCommentStart(src, i)) {
      i = skipComment(src, i)
      continue
    }
    if (inJsx && depth === 0 && ch !== "{") {
      jsxText += ch
      i += 1
      continue
    }
    if (ch === "{") depth += 1
    else if (ch === "}") depth -= 1
    if (ch === '"' || ch === "'" || ch === "`") {
      const end = skipString(src, i)
      const literal = src.slice(i + 1, end - 1)
      const before = src.slice(0, i).replace(/\s+$/, "")
      const after = src.slice(end).replace(/^\s+/, "")
      const tKey = /(?:^|[^\w$.])t\($/.test(before)
      const placeholder = /\.replace\($/.test(before) && /^\{\w+\}$/.test(literal)
      const compared = /[!=]==?$/.test(before) || /^[!=]==?/.test(after)
      if (tKey && !REGISTERED.has(literal)) problems.push(`t("${literal}") is not in STATUS_LINES`)
      if (!tKey && !placeholder && !compared && (ch === "`" || !site.translatesItself || !REGISTERED.has(literal))) {
        problems.push(`shows ${ch}${literal}${ch} without STATUS_LINES`)
      }
      i = end
      continue
    }
    i += 1
  }
  if (jsxText.trim()) problems.push(`shows the text "${jsxText.trim()}" without STATUS_LINES`)
  // The surfaces that render a line as given need it translated: `t(STATUS_LINES.x)`, never the bare key.
  if (!site.translatesItself) {
    for (const match of src.matchAll(/STATUS_LINES\.\w+/g)) {
      if (!/\bt\($/.test(src.slice(0, match.index).replace(/\s+$/, ""))) {
        problems.push(`${match[0]} is shown without t()`)
      }
    }
  }
  return problems
}

/** The UI source: every .ts and .tsx file except tests and the locale dictionaries (data, not UI). */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "__tests__" || entry === "locales") continue
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if (/\.tsx?$/.test(entry) && !/\.(test|spec|stories)\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

const SITES = ["app", "components"].flatMap((root) =>
  sourceFiles(path.join(WEBAPP, root)).flatMap((full) =>
    sitesIn(path.relative(WEBAPP, full).replace(/\\/g, "/"), readFileSync(full, "utf8")),
  ),
)

describe("the source scan for status lines", () => {
  it("finds the status lines of every action surface", () => {
    // A scan that finds nothing would pass anything: each surface that shows a status line must be seen.
    const files = new Set(SITES.map((site) => site.file))
    // Since the button design (8 Dec 2026) only empty pickers and the next steps that feed the button keep a line.
    for (const file of [
      "app/components/action-page/action-select-stage.tsx",
      "app/components/action-page/borrow-action-page-client.tsx",
      "app/components/action-page/lend-action-page-client.tsx",
      "app/components/action-page/loop-action-page-client.tsx",
    ]) {
      expect(files, file).toContain(file)
    }
    expect(SITES.length).toBeGreaterThan(5)
  })

  it("shows every status line from STATUS_LINES", () => {
    const problems = SITES.flatMap((site) =>
      problemsIn(site).map((problem) => `${site.file}:${site.line} (${site.kind}) ${problem}`),
    )
    expect(problems, problems.join("\n")).toEqual([])
  })

  it("flags a sentence written inline", () => {
    // The scan itself, on the kinds of line it must catch and the ones it must let through.
    const check = (code: string) => sitesIn("example.tsx", code).flatMap(problemsIn)
    expect(check(`const step = { status: t("No USDC in this wallet."), action: null }`)).toHaveLength(1)
    expect(check(`const step = { status: "Nothing here", action: null }`)).toHaveLength(1)
    expect(check(`const statusLine = ready ? null : \`Keep \${amount} ETH for fees.\`\n`)).toHaveLength(1)
    expect(check(`<ActionStatusLine>Can't load right now</ActionStatusLine>`)).toHaveLength(1)
    expect(check(`<ActionStatusLine>{STATUS_LINES.cantLoad}</ActionStatusLine>`)).toHaveLength(1)
    expect(check(`<Stage emptyDescription="Deposit first, then withdraw from here." />`)).toHaveLength(1)
    expect(check(`const step = { status: t(STATUS_LINES.noToken).replace("{symbol}", symbol), action: null }`)).toEqual(
      [],
    )
    expect(check(`<Stage emptyTitle={kind === "withdraw" ? STATUS_LINES.noDepositsFound : STATUS_LINES.noTokens} />`)).toEqual(
      [],
    )
    expect(check(`<ActionStatusLine>{t("Can't load")}</ActionStatusLine>`)).toEqual([])
    // A comment that happens to say "status:" is not a site, whatever follows it.
    expect(sitesIn("example.tsx", `{/* A form, not a status: only the card's own line. */}\n<div role="status" />, action`)).toEqual([])
    expect(sitesIn("example.tsx", `// not a status: t("Nothing here"), action\nconst a = 1`)).toEqual([])
  })
})

describe("an action card says nothing but its button", () => {
  // Owner's rule (8 Dec 2026): no status line above the button and no hint under the amount, on any action form. The
  // reason goes on the shared main button (`ActionMainButton`); only the receipt pages keep their own message.
  // Receipts moved to /activity/[hash] on 22 Dec 2026 (/transactions redirects).
  const RECEIPT_PAGES = /^app\/activity\/\[hash\]\//
  it("renders no ActionStatusLine and no amount hint outside the receipt pages", () => {
    const offenders = SITES.filter((site) => (site.kind === "<ActionStatusLine>" || site.kind === "assetEmptyHint") && !RECEIPT_PAGES.test(site.file))
    expect(offenders.map((site) => `${site.file}:${site.line}`)).toEqual([])
  })
})
