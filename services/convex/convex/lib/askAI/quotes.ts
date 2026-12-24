// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * A quote-reply travels in the question as markdown: each quote as leading "> " lines, a blank line between, then the
 * person's own words (webapp/app/ask/components/ask-ai-quote.tsx `formatAskAIQuotes`). Read here the way the webapp's
 * `splitAskAIQuotes` reads it, so routing can read the person's words first: behind a quote, a request such as
 * "borrow 100 USDC" never matched the patterns that read a request from its first word.
 */
export function splitQuotedPrompt(text: string): { quotes: string[]; body: string } {
  const lines = text.split(/\r?\n/)
  const quotes: string[] = []
  let current: string[] | null = null
  let index = 0
  for (; index < lines.length; index++) {
    const line = lines[index]!
    const quoted = /^>\s?(.*)$/.exec(line)
    if (quoted) {
      ;(current ??= []).push(quoted[1] ?? "")
      continue
    }
    if (line.trim() === "") {
      if (current) quotes.push(current.join("\n").trim())
      current = null
      continue
    }
    break
  }
  if (current) quotes.push(current.join("\n").trim())
  const kept = quotes.filter(Boolean)
  return kept.length ? { quotes: kept, body: lines.slice(index).join("\n").trim() } : { quotes: [], body: text }
}

/** The person's own words of a quote-reply (the quotes alone when they wrote none); any other question as it is. */
export function questionWords(text: string): string {
  const { quotes, body } = splitQuotedPrompt(text)
  return quotes.length && !body ? quotes.join("\n\n") : body
}
