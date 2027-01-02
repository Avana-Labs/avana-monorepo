/** Hiragana and katakana: written only in Japanese, so any of them marks the text as Japanese. */
const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/

/**
 * The `lang` for a message's words when they are Japanese, whatever the app's language. Diatype has no Japanese, so
 * the browser fills it in; without the language it may take kanji and kana from different fonts, kanji a step bolder.
 * Marked Japanese, globals.css gives both one family at one weight.
 */
export function askAITextLang(text: string | null | undefined): "ja" | undefined {
  return text && KANA.test(text) ? "ja" : undefined
}
