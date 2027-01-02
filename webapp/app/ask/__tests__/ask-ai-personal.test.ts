import { describe, expect, it } from "vitest"
import { APP_CURRENCIES, APP_LANGUAGES, currencyForLanguage } from "@/convex/lib/askAI/personalTouch"
import { CURRENCY_OPTIONS, LANGUAGE_OPTIONS } from "@/app/components/display-preferences"
import { askerFor, personalChanges } from "../ask-ai-personal"

const NOW = 1_800_000_000_000
const chat = [
  { id: "u1", role: "user" },
  { id: "a1", role: "assistant" },
  { id: "u2", role: "user" },
  { id: "a2", role: "assistant" },
]

describe("Ask AI's languages and currencies are the app's", () => {
  it("offers every language the globe panel lists, and only those", () => {
    expect(Object.keys(APP_LANGUAGES).sort()).toEqual(LANGUAGE_OPTIONS.map((option) => option.code).sort())
  })

  it("pairs a language only with a currency the globe panel lists", () => {
    expect([...APP_CURRENCIES].sort()).toEqual(CURRENCY_OPTIONS.map((option) => option.code).sort())
    for (const option of LANGUAGE_OPTIONS) {
      const currency = currencyForLanguage(option.code as keyof typeof APP_LANGUAGES, { currency: "USD" })
      if (currency) expect(CURRENCY_OPTIONS.some((row) => row.code === currency)).toBe(true)
    }
  })
})

describe("what an answer settles, as the page applies it", () => {
  it("switches the language and currency a yes settled, once", () => {
    const parts = new Map([["a2", { personal: { languageSwitch: { language: "JA", currency: "JPY", at: NOW } } }]])
    const changes = personalChanges(chat, (id) => parts.get(id), new Set(["u2"]), NOW - 1, new Set())
    expect(changes).toEqual([{ key: "a2:language", language: "JA", currency: "JPY" }])
    expect(personalChanges(chat, (id) => parts.get(id), new Set(["u2"]), NOW - 1, new Set(["a2:language"]))).toEqual([])
  })

  it("switches only the language when no currency was settled", () => {
    const parts = new Map([["a2", { personal: { languageSwitch: { language: "FR", at: NOW } } }]])
    expect(personalChanges(chat, (id) => parts.get(id), new Set(["u2"]), NOW - 1, new Set())).toEqual([{ key: "a2:language", language: "FR" }])
  })

  it("never applies an answer to a question sent from another tab or device", () => {
    const parts = new Map([["a2", { personal: { languageSwitch: { language: "JA", currency: "JPY", at: NOW } } }]])
    expect(personalChanges(chat, (id) => parts.get(id), new Set(["u1"]), NOW - 1, new Set())).toEqual([])
  })

  it("never applies one settled before the page opened", () => {
    const parts = new Map([["a2", { personal: { languageSwitch: { language: "JA", at: NOW } } }]])
    expect(personalChanges(chat, (id) => parts.get(id), new Set(["u2"]), NOW + 1, new Set())).toEqual([])
  })

  it("drops a language or currency the app does not have", () => {
    const parts = new Map([["a2", { personal: { languageSwitch: { language: "XX", at: NOW } } }], ["a1", { personal: { languageSwitch: { language: "DE", currency: "DOGE", at: NOW } } }]])
    expect(personalChanges(chat, (id) => parts.get(id), new Set(["u1", "u2"]), NOW - 1, new Set())).toEqual([{ key: "a1:language", language: "DE" }])
  })

  it("saves a name given, as the profile keeps it", () => {
    const parts = new Map([["a2", { personal: { nameSave: { name: " Tomas ", at: NOW } } }]])
    expect(personalChanges(chat, (id) => parts.get(id), new Set(["u2"]), NOW - 1, new Set())).toEqual([{ key: "a2:name", name: "Tomas" }])
  })
})

describe("what a message says of the tab", () => {
  it("carries the language, currency, region and whether a name is set", () => {
    expect(askerFor("EN", "USD", false, "ja-JP")).toEqual({ language: "EN", currency: "USD", region: "ja-JP", named: false })
    expect(askerFor(undefined, undefined, true, "")).toEqual({ named: true })
  })
})
