import { describe, expect, it } from "vitest"
import { asSentence, isVoiceConfirm } from "../components/ask-ai-voice"
import { asProposal } from "../components/ask-ai-action-proposal"

describe("Ask AI voice approval", () => {
  it("hears a short yes as a confirmation", () => {
    for (const phrase of ["yes", "Confirm.", "do it", "go ahead!"]) expect(isVoiceConfirm(phrase)).toBe(true)
  })
  it("treats anything longer as a question", () => {
    for (const phrase of ["yes but what about fees", "don't do it", "confirm my balance"]) expect(isVoiceConfirm(phrase)).toBe(false)
  })
})

describe("Ask AI proposals", () => {
  it("keeps intent and drops anything that is not a proposal", () => {
    expect(asProposal({ proposed: true, type: "swap", from: "eth", to: "usdc", amount: "0.1" })).toMatchObject({ type: "swap" })
    expect(asProposal({ proposed: true, type: "action", product: "lend", kind: "deposit" })).toMatchObject({ product: "lend" })
    expect(asProposal({ proposed: false, message: "no" })).toBeNull()
    expect(asProposal({ proposed: true, type: "action" })).toBeNull()
  })
})

describe("spoken yes and no in every app language", () => {
  it("reads yes and no in the chosen language and in English", async () => {
    const { yesNoAnswer } = await import("../components/ask-ai-voice")
    expect(yesNoAnswer("Oui.", "fr")).toBe("confirm")
    expect(yesNoAnswer("non", "fr")).toBe("cancel")
    expect(yesNoAnswer("确认。", "zh-Hans")).toBe("confirm")
    expect(yesNoAnswer("いいえ", "ja")).toBe("cancel")
    expect(yesNoAnswer("Да!", "ru")).toBe("confirm")
    expect(yesNoAnswer("yes", "de")).toBe("confirm")
    expect(yesNoAnswer("what is my health factor?", "en")).toBeNull()
  })
})

describe("Ask AI dictation written as sentences", () => {
  it("starts a sentence with a capital, as the server writes it", () => {
    expect(asSentence("what does earn pay", "")).toBe("What does earn pay")
    expect(asSentence("and the fee", "Deposit 100 USDC.")).toBe("And the fee")
    expect(asSentence("and the fee", "Deposit 100 USDC and")).toBe("and the fee")
  })
  it("writes I for i in English only", () => {
    expect(asSentence("can i borrow, i'm new", "")).toBe("Can I borrow, I'm new")
    expect(asSentence("i prestiti", "", "it")).toBe("I prestiti")
    expect(asSentence("e i prestiti", "", "it")).toBe("E i prestiti")
  })
  it("capitalises each new sentence and leaves the server's own words as they are", () => {
    expect(asSentence("done. next one", "")).toBe("Done. Next one")
    expect(asSentence("Deposit 100 USDC in Earn.", "")).toBe("Deposit 100 USDC in Earn.")
  })
})
