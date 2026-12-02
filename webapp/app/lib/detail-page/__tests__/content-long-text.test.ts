import { describe, expect, it } from "vitest"
import { applyDetailContentOverlay } from "../live-detail-helpers"

const detail = {
  about: { description: "Base text.", stats: [], history: [] },
  faqs: [],
} as unknown as Parameters<typeof applyDetailContentOverlay>[0]

describe("About text from listing content", () => {
  it("shows the listing's full text when it gives one, else its description", () => {
    const content = { description: "Short.", stats: [], history: [], faqs: [] }
    expect(applyDetailContentOverlay(detail, { ...content, longText: "The full story." }).about.description).toBe("The full story.")
    expect(applyDetailContentOverlay(detail, content).about.description).toBe("Short.")
  })

  it("keeps the page's own About text when the listing has none", () => {
    expect(applyDetailContentOverlay(detail, null, { clearWhenMissing: true }).about.description).toBe("Base text.")
    const empty = { description: "", stats: [], history: [], faqs: [] }
    expect(applyDetailContentOverlay(detail, empty).about.description).toBe("Base text.")
  })

  it("retains general FAQs until a listing supplies its own questions", () => {
    const base = { ...detail, faqs: [{ question: "How do I repay?", answer: "Open Repay." }] }
    const content = { description: "Short.", stats: [], history: [], faqs: [] }
    expect(applyDetailContentOverlay(base, content).faqs).toEqual(base.faqs)
    expect(applyDetailContentOverlay(base, null, { clearWhenMissing: true }).faqs).toEqual(base.faqs)
    const custom = [{ question: "How is this pool quoted?", answer: "The LP oracle prices its tokens." }]
    expect(applyDetailContentOverlay(base, { ...content, faqs: custom }).faqs).toEqual(custom)
  })
})
