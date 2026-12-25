import { describe, expect, it } from "vitest"
import { translateWith } from "@/app/lib/i18n/translate-core"
import type { TranslationDictionary } from "@/app/lib/i18n/types"
import { buildAssetFaqs, buildLendFaqs, buildPoolFaqs } from "../content-model"
import { FAQ_TEMPLATES, localizeFaqs } from "../localize-faqs"

const LANGUAGES = ["ar", "de", "es", "fr", "hi", "id", "ja", "ko", "nl", "pt", "ru", "tr", "zh"]
const slotsOf = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort()

describe("detail page FAQs in the viewer's language", () => {
  it.each(LANGUAGES)("%s translates every question and answer and keeps its slots", async (language) => {
    const dict = ((await import(`../../i18n/locales/${language}.ts`)) as { default: TranslationDictionary }).default
    for (const text of FAQ_TEMPLATES.flatMap((faq) => [faq.question, faq.answer])) {
      expect(dict[text], text).toBeTruthy()
      expect(dict[text]).not.toBe(text)
      for (const slot of slotsOf(dict[text]!)) expect(slotsOf(text)).toContain(slot)
    }
    const faqs = [...buildAssetFaqs("GHO", "Gho Token"), ...buildLendFaqs("USDC", "USD Coin"), ...buildPoolFaqs("WETH / USDC")]
    localizeFaqs(faqs, (key) => translateWith(dict, key)).forEach((faq, index) => {
      expect(faq.question).not.toBe(faqs[index]!.question)
      expect(faq.answer).not.toBe(faqs[index]!.answer)
      expect(faq.question + faq.answer).not.toMatch(/[{}]/)
    })
  })

  it("reads the same in English and leaves a listing's own FAQs alone", () => {
    const faqs = [...buildAssetFaqs("GHO", "Gho Token"), ...buildPoolFaqs("GHO / USDC"), { question: "Who runs it?", answer: "Aave." }]
    expect(localizeFaqs(faqs, (key) => key)).toEqual(faqs)
  })
})
