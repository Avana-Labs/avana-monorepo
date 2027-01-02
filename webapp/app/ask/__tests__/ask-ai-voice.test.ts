import { describe, expect, it } from "vitest"
import { asSentence, avanaWords, isVoiceConfirm, pauseMark } from "../components/ask-ai-voice"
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

describe("Ask AI dictation writes Avana's names as the app does", () => {
  it("writes every ticker in the app's own case, whole or spelled out", () => {
    expect(avanaWords("what does wsteth earn")).toBe("what does wstETH earn")
    expect(avanaWords("deposit apy for usde")).toBe("deposit APY for USDe")
    expect(avanaWords("rate for tbtc and cbbtc")).toBe("rate for tBTC and cbBTC")
    expect(avanaWords("reth cbeth and stkgho")).toBe("rETH cbETH and stkGHO")
    expect(avanaWords("w s t e t h")).toBe("wstETH")
    expect(avanaWords("le gho dans ambrello", "fr-FR")).toBe("le GHO dans Umbrella")
    expect(avanaWords("quel spoc a le taux le plus bas", "fr-FR")).toBe("quel Spoke a le taux le plus bas")
  })
  it("never changes ETH inside another word, or an everyday word", () => {
    expect(avanaWords("eth and wsteth")).toBe("ETH and wstETH")
    expect(avanaWords("the method on ethereum")).toBe("the method on ethereum")
    expect(avanaWords("a ghost at the university")).toBe("a ghost at the university")
    expect(avanaWords("link uni")).toBe("link uni")
    // Italian "dai" ("from the") stays a word; in English it is the ticker.
    expect(avanaWords("prendi dai tuoi depositi", "it-IT")).toBe("prendi dai tuoi depositi")
    expect(avanaWords("deposit dai", "en-US")).toBe("deposit DAI")
  })
})

describe("Ask AI dictation keeps one sentence across a pause", () => {
  it("a phrase in lower case takes the mark the pause wrote", () => {
    expect(pauseMark("What is the borrow rate for USDC? ", "right now?")).toEqual({ at: 32, length: 1 })
    expect(pauseMark("Deposit 1 GHO in Aave.", "right now.")).toEqual({ at: 21, length: 1 })
    expect(pauseMark("Really?! ", "and then")).toEqual({ at: 6, length: 2 })
  })
  it("a new sentence, a mark that is not an end, or words with no lower-case start keep it", () => {
    expect(pauseMark("What is the borrow rate for USDC? ", "Right now?")).toBeNull()
    expect(pauseMark("What is the borrow rate for USDC? ", "And for GHO?")).toBeNull()
    expect(pauseMark("Wait... ", "right now")).toBeNull()
    expect(pauseMark("Rates in the U.S. ", "today")).toBeNull()
    expect(pauseMark("Borrow 5 GHO and ", "right now")).toBeNull()
    expect(pauseMark("Borrow 5 GHO. ", "100")).toBeNull()
    expect(pauseMark("借りたい。", "いくら")).toBeNull()
  })
})
