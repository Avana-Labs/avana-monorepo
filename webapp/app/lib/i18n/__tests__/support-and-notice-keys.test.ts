import { describe, expect, it } from "vitest"
import type { TranslationDictionary } from "../types"

const CODES = ["ar", "de", "es", "fr", "hi", "id", "ja", "ko", "nl", "pt", "ru", "tr", "zh"] as const

const KEYS = [
  "My loop is pending",
  "I can't close or deleverage",
  "Why did my health factor drop?",
  "I can't withdraw",
  "My transaction failed",
  "My health factor is low",
  "My swap got less than expected",
  "Estimate at oracle prices",
  "This is taking longer than usual.",
  "Block",
  "Avana can't be reached right now. Try again in a moment.",
  "The network is busy right now, so nothing was sent. Try again in a moment.",
]

describe("support topics, the swap price line and the wallet dialog's words", () => {
  it.each(CODES)("%s has them all", async (code) => {
    const dict = ((await import(`../locales/${code}.ts`)) as { default: TranslationDictionary }).default
    for (const key of KEYS) expect(dict[key], key).toBeTruthy()
    expect(dict["Quote is {pct}% above the market price"]).toContain("{pct}")
    expect(dict["Quote is {pct}% below the market price"]).toContain("{pct}")
    expect(dict["$1,000 of {pair}"]).toContain("{pair}")
    for (const key of ["By connecting your wallet, you agree to the", "Terms of Service", "and", "Privacy Policy", "Unlimited"]) {
      expect(dict[key], key).toBeTruthy()
    }
  })
})
