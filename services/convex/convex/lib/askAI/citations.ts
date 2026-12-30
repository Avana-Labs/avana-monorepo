// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/** A source as an answer's Sources list keeps it; `n` is the number its passages carry in the text the model reads. */
export type NumberedSource = {
  domain: string
  title: string
  locator: string
  url?: string
  kind?: string
  version?: string
  n?: number
}

/** How the knowledge search joins its passages (askAIRag.searchAvanaCorpus). */
export const PASSAGE_BREAK = "\n\n---\n\n"

/** One document, one number: its passages share the address the Sources list opens. */
const sourceKey = (source: NumberedSource) => source.url ?? `${source.domain}::${source.title}`

type KnowledgeResult = { status: string; text?: string; sources: unknown[] }

/**
 * Numbers a turn's documents as the model reads them. Each read's passages are labelled "[n]" and its sources carry the
 * same `n`, counted across every read in the turn, so a "[2]" in the answer opens the document behind that claim.
 */
export function createCitationBook() {
  const numbers = new Map<string, number>()
  const numberOf = (source: NumberedSource) => {
    const key = sourceKey(source)
    const known = numbers.get(key)
    if (known !== undefined) return known
    const next = numbers.size + 1
    numbers.set(key, next)
    return next
  }
  return {
    cite<T extends KnowledgeResult>(result: T): T {
      if (result.status !== "available" || typeof result.text !== "string") return result
      const sources = (result.sources as NumberedSource[]).map((source) => ({ ...source, n: numberOf(source) }))
      const passages = result.text.split(PASSAGE_BREAK)
      if (passages.length !== sources.length) return { ...result, sources }
      return { ...result, sources, text: passages.map((passage, index) => `[${sources[index]!.n}] ${passage}`).join(PASSAGE_BREAK) }
    },
  }
}

/** The numbers an answer cites ("[1]", "[1, 3]"), in the order they appear, each once. A link's "[text](…)" is never one. */
export function citedNumbers(text: string): number[] {
  const found: number[] = []
  for (const match of text.matchAll(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g))
    for (const part of match[1]!.split(","))
      if (!found.includes(Number(part))) found.push(Number(part))
  return found
}
