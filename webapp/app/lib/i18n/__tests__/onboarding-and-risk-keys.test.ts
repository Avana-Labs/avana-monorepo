import { describe, expect, it } from "vitest"
import type { TranslationDictionary } from "../types"

const CODES = ["ar", "de", "es", "fr", "hi", "id", "ja", "ko", "nl", "pt", "ru", "tr", "zh"] as const

const KEYS = [
  "Welcome to {network}",
  "Loan-to-value at which the position becomes eligible for liquidation.",
  "The approval reverted.",
  "The wallet did not return the transaction.",
  "The pledge reverted.",
  "Still pending",
  "Still pending. Check Activity for the result.",
  "Check Activity for the result.",
  "Your wallet shows the result when it lands.",
  "Cancelled in your wallet.",
  "Not found. Check your wallet.",
]

describe("onboarding welcome and risk texts", () => {
  it.each(CODES)("%s translates each, and keeps the network where its grammar puts it", async (code) => {
    const dict = ((await import(`../locales/${code}.ts`)) as { default: TranslationDictionary }).default
    for (const key of KEYS) expect(dict[key], key).toBeTruthy()
    expect(dict["Welcome to {network}"]).toContain("{network}")
  })
})
