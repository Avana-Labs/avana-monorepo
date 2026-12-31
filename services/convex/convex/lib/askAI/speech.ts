// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** The most one speech call reads (OpenAI's own limit for one request); a longer answer is read in parts. */
export const SPEECH_PART_CHARS = 4_000

/** An answer as it is read aloud: no markdown marks, table rules, citation numbers, links' addresses or follow-up arrow. */
export function spokenAnswer(markdown: string): string {
  return markdown
    .replace(/```[a-z]*\n?/gi, "")
    .split("\n")
    .filter((line) => !/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line))
    .map((line) =>
      /^\s*\|.*\|\s*$/.test(line)
        ? line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()).filter(Boolean).join(", ")
        : line,
    )
    .join("\n")
    .replace(/\s*\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*→\s*/gm, "")
    .replace(/^\s*>\s*(?:\[!\w+\])?\s*/gm, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_\n]*\S|\S)[*_](?=\s|[.,!?]|$)/g, "$1$2")
    .replace(/\n{2,}/g, "\n")
    .trim()
}

/** The answer cut at sentence ends into parts one speech call can read. */
export function speechParts(text: string, size = SPEECH_PART_CHARS): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > size) {
    const cut = Math.max(rest.lastIndexOf(". ", size), rest.lastIndexOf("\n", size))
    const at = cut > size / 2 ? cut + 1 : size
    parts.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) parts.push(rest)
  return parts
}
