"use client"

import type { ReactNode } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"

type HastNode = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] }

/**
 * A dollar amount as an answer writes it: "$1,234.56", "$40.6K", "$1.2 M". Never inside a word or after another "$", never
 * an amount grouped another way ("$1.234,56", "$1,23,456"), and never one end of a range ("$1–2M").
 */
const MONEY =
  /(?<![\w$]|[\d%KMB]\s?[–—-]\s?)\$\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s?([KMB])(?![A-Za-z]))?(?![.,]?\d|[A-Za-z]|\s?[KMB](?![A-Za-z]))(?!\s?[–—-]\s?\$?\d)/g
/** A sentence naming dollars or another currency is about money in that currency: its amounts stay as written. */
const OTHER_CURRENCY = /\b(?:USD|EUR|GBP|JPY|CNY|INR|dollars?|d[óo]lar(?:es)?|dollari|dollaro)\b|US\$|[€£¥₹]/i
/** "$12.500" reads as twelve and a half only to an American: three decimals after a whole amount are left as written. */
const plainAmount = (digits: string) => !/^[1-9][\d,]*\.\d{3,}$/.test(digits)
const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 }

/** The dollar amount a text names, in dollars, or null when it names none. */
export function moneyValue(text: string): { usd: number; compact: boolean } | null {
  // Its own copy: a shared global pattern keeps its place between calls.
  const match = new RegExp(`^(?:${MONEY.source})$`).exec(text)
  if (!match || !plainAmount(match[1]!)) return null
  const amount = Number(match[1]!.replace(/,/g, ""))
  const scale = match[2] ? SCALE[match[2]]! : 1
  return Number.isFinite(amount) ? { usd: amount * scale, compact: Boolean(match[2]) } : null
}

/**
 * The dollar amounts an answer writes, marked so each shows in the currency the person picked, as the app's cards do;
 * never inside code or a link.
 */
export function moneyWords() {
  const walk = (node: HastNode) => {
    if (!node.children || node.tagName === "code" || node.tagName === "pre" || node.tagName === "a") return
    node.children = node.children.flatMap((child): HastNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child)
        return [child]
      }
      const text = child.value
      if (OTHER_CURRENCY.test(text)) return [child]
      const out: HastNode[] = []
      let last = 0
      for (const match of text.matchAll(MONEY)) {
        if (!plainAmount(match[1]!)) continue
        const at = match.index!
        if (at > last) out.push({ type: "text", value: text.slice(last, at) })
        out.push({ type: "element", tagName: "span", properties: { dataMoney: "usd" }, children: [{ type: "text", value: match[0] }] })
        last = at + match[0].length
      }
      if (!out.length) return [child]
      if (last < text.length) out.push({ type: "text", value: text.slice(last) })
      return out
    })
  }
  return walk
}

const textOf = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(textOf).join("")
      : node && typeof node === "object" && "props" in node
        ? textOf((node as { props: { children?: ReactNode } }).props.children)
        : ""

type Currency = ReturnType<typeof useCurrency>

/** An amount in the picked currency; a price under a dollar keeps its digits ("$0.9998"), as the app's prices do. */
const shown = (value: { usd: number; compact: boolean }, currency: Currency) =>
  value.compact ? currency.compact(value.usd) : Math.abs(value.usd) < 1 ? currency.price(value.usd) : currency.exact(value.usd)

/**
 * An answer's text as the screen shows it, for Copy: its dollar amounts in the picked currency, by the same rules as the
 * answer's words, and never inside code.
 */
export function withPickedCurrency(text: string, currency: Currency): string {
  if (currency.isUsd) return text
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((piece, index) =>
      index % 2
        ? piece
        : piece
            .split("\n")
            .map((line) =>
              OTHER_CURRENCY.test(line)
                ? line
                : line.replace(MONEY, (written, digits: string) => {
                    const value = plainAmount(digits) ? moneyValue(written) : null
                    return value ? shown(value, currency) : written
                  }),
            )
            .join("\n"),
    )
    .join("")
}

/** A dollar amount in an answer: as written in dollars, or in the picked currency at the app's rate. */
export function AskAIMoney({ children }: { children?: ReactNode }) {
  const currency = useCurrency()
  const written = textOf(children)
  const value = currency.isUsd ? null : moneyValue(written)
  if (!value) return <span className="whitespace-nowrap">{children}</span>
  return (
    <span className="whitespace-nowrap" data-testid="ask-ai-money">
      {shown(value, currency)}
    </span>
  )
}
