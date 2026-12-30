// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v } from "convex/values"

/** Something the person picked with "@" in the input: a market, a token or one of their positions. */
export type AskAIMention = { kind: "market" | "token" | "position"; label: string; id?: string }

export const askAIMentionsValidator = v.array(
  v.object({
    kind: v.union(v.literal("market"), v.literal("token"), v.literal("position")),
    label: v.string(),
    id: v.optional(v.string()),
  }),
)

/** Longer than any market, token or position name: a label past it is cut, never refused. */
const LABEL_CHARS = 80
const ID_CHARS = 200

/** The picked references as stored: trimmed, plain text, each once. */
export function cleanMentions(mentions: readonly AskAIMention[] | undefined): AskAIMention[] {
  const seen = new Set<string>()
  const kept: AskAIMention[] = []
  for (const mention of mentions ?? []) {
    const label = mention.label.replace(/[\r\n\t]+/g, " ").trim().slice(0, LABEL_CHARS)
    const id = mention.id?.replace(/[\r\n\t]+/g, "").trim().slice(0, ID_CHARS)
    const key = `${mention.kind}:${(id || label).toLowerCase()}`
    if (!label || seen.has(key)) continue
    seen.add(key)
    kept.push({ kind: mention.kind, label, ...(id ? { id } : {}) })
  }
  return kept
}

/** The note the model reads beside the question: the exact things the person pointed at, so "this one" is never guessed. */
export function mentionsNote(mentions: readonly AskAIMention[] | undefined): string {
  const kept = cleanMentions(mentions)
  if (!kept.length) return ""
  const named = kept.map((mention) => `${mention.kind} ${JSON.stringify(mention.label)}${mention.id ? ` (${JSON.stringify(mention.id)})` : ""}`)
  return `(The person picked these exact references from the app: ${named.join("; ")}. Answer about exactly these; "this", "it" or "them" means them.)`
}
