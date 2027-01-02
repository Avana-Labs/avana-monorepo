// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Dictation's words written the way the app writes them. Shared by the server's transcript (askAIVoice.transcribe) and the
 * browser's live words (webapp ask-ai-voice.tsx), so both write "wstETH", never "WSTETH".
 */

/** Tickers a speech model writes in the wrong case ("USDE", "TBTC"). Never one that is also an everyday word (Italian "dai", French "uni", "link"). */
export const VOICE_TICKERS = ["USDC", "USDT", "USDe", "USDS", "GHO", "stkGHO", "WETH", "wstETH", "rETH", "cbETH", "WBTC", "cbBTC", "tBTC"] as const

/** Avana's own names. */
const VOICE_NAMES = ["Aave", "Avana", "Uniswap", "Umbrella", "Sepolia"] as const

/** Short words that also come as plurals ("LPs", "APYs"). */
const VOICE_PLURALS = ["LP", "LTV", "APY", "APR"] as const

/** Made-up words a speech model writes for Avana's names: none is a word in any language, so they are safe to replace. */
const MISHEARD: Array<[RegExp, string]> = [
  [/^ambrell[ao]$/i, "Umbrella"],
  [/^spo(?:c|ck)$/i, "Spoke"],
  [/^spo(?:c|ck)s$/i, "Spokes"],
]

const WRITTEN = new Map<string, string>([...VOICE_TICKERS, ...VOICE_NAMES].map((name) => [name.toLowerCase(), name]))
for (const short of VOICE_PLURALS) {
  WRITTEN.set(short.toLowerCase(), short)
  WRITTEN.set(`${short.toLowerCase()}s`, `${short}s`)
}

/** A whole word only: letters or digits on either side (any script) keep it, so "wstETH" never loses its "ETH" and "ghost" stays. */
const WORD = /(?<![\p{L}\p{N}_])[\p{L}\p{N}]+(?![\p{L}\p{N}_])/gu

/** The transcript with Avana's tickers and names in the app's own case, and its known mishearings ("Ambrello", "SPOC") fixed. */
export function writtenNames(text: string): string {
  // "Avana" heard as a version of Aave that does not exist ("Aave V9"): Aave's own versions (v3, v4) stay.
  return text.replace(/(?<![\p{L}\p{N}])aave\s*v\s*9(?![\p{L}\p{N}])/giu, "Avana").replace(WORD, (word) => {
    const written = WRITTEN.get(word.toLowerCase())
    if (written) return written
    for (const [heard, name] of MISHEARD) if (heard.test(word)) return name
    return word
  })
}

/** How much of the dictation's earlier text goes with a phrase, so a phrase after a pause goes on the same sentence. */
export const MAX_VOICE_BEFORE = 200

/** The end of the earlier text, one line, at most MAX_VOICE_BEFORE characters and starting on a whole word. */
export function precedingText(before: string | undefined | null): string {
  // eslint-disable-next-line no-control-regex
  const flat = (before ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
  if (flat.length <= MAX_VOICE_BEFORE) return flat
  let tail = flat.slice(-MAX_VOICE_BEFORE)
  // Cut inside a word: that word is left out. Text with no spaces (Chinese, Japanese) keeps the cut.
  const inWord = /[\p{L}\p{N}]/u.test(flat[flat.length - MAX_VOICE_BEFORE - 1] ?? "") && /^[\p{L}\p{N}]/u.test(tail)
  const space = tail.indexOf(" ")
  if (inWord && space > 0) tail = tail.slice(space + 1)
  return tail.trim()
}

const key = (word: string) => word.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
const words = (text: string) => text.split(/\s+/).filter(Boolean)

/**
 * The phrase's words without the earlier text the model was given: a reply that is that text, or ends it, is not speech,
 * and a reply that starts by writing it again keeps only what comes after.
 */
export function withoutPreceding(reply: string, preceding: string): string {
  if (!preceding) return reply
  const said = words(reply)
  const saidKeys = said.map(key)
  const beforeKeys = words(preceding).map(key).filter(Boolean)
  const all = saidKeys.filter(Boolean).join("")
  const earlier = beforeKeys.join("")
  if (!all) return reply
  if (all === earlier) return ""
  // The end of the earlier text again (a few words, or a long run in a language without spaces).
  if (earlier.endsWith(all) && (saidKeys.filter(Boolean).length >= 3 || all.length >= 8)) return ""
  for (let size = Math.min(said.length - 1, beforeKeys.length); size >= 3; size--) {
    if (saidKeys.slice(0, size).every((word, index) => word === beforeKeys[beforeKeys.length - size + index])) return said.slice(size).join(" ")
  }
  return reply
}

/** The server's transcript as it goes in the box: without an echo of the earlier text, and with Avana's names written as the app writes them. */
export function heardText(reply: string, preceding = ""): string {
  return writtenNames(withoutPreceding(reply.trim(), preceding)).trim()
}
