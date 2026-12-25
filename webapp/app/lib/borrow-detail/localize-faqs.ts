import { buildAssetFaqs, buildLendFaqs, buildPoolFaqs, type FaqContent } from "./content-model"

type T = (key: string) => string

/** Every template with its slots left open ("What is {symbol}?"): the question and the answer are translation keys. */
export const FAQ_TEMPLATES: readonly FaqContent[] = [
  ...buildAssetFaqs("{symbol}", "{name}"),
  ...buildLendFaqs("{symbol}", "{name}"),
  ...buildPoolFaqs("{name}"),
]

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Matches a rendered template and reads its slots back; a slot used twice must hold the same text. */
function matcher(template: string): RegExp {
  const seen = new Set<string>()
  const source = template
    .split(/(\{\w+\})/)
    .map((part) => {
      const slot = part.match(/^\{(\w+)\}$/)?.[1]
      if (!slot) return escape(part)
      if (seen.has(slot)) return `\\k<${slot}>`
      seen.add(slot)
      return `(?<${slot}>.+?)`
    })
    .join("")
  return new RegExp(`^${source}$`, "s")
}

// The answers alone tell the templates apart ("What is GHO?" is both an asset's and a pool's question).
const MATCHERS = FAQ_TEMPLATES.map((template) => ({
  template,
  question: matcher(template.question),
  answer: matcher(template.answer),
}))

const fill = (sentence: string, slots: Record<string, string>) =>
  sentence.replace(/\{(\w+)\}/g, (whole, slot: string) => slots[slot] ?? whole)

/** A detail page's FAQs in the viewer's language, seeded or built here; a listing's own FAQs stay as written. */
export function localizeFaqs(faqs: readonly FaqContent[], t: T): FaqContent[] {
  return faqs.map((faq) => {
    for (const { template, question, answer } of MATCHERS) {
      const inAnswer = faq.answer.match(answer)
      const inQuestion = inAnswer && faq.question.match(question)
      if (!inAnswer || !inQuestion) continue
      const slots = { ...inAnswer.groups, ...inQuestion.groups }
      return { question: fill(t(template.question), slots), answer: fill(t(template.answer), slots) }
    }
    return faq
  })
}
