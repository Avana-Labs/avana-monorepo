// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { yesNoAnswer, yesNoAnyLanguage } from "../../convex/lib/askAI/yesNo"

const each = (answer: "confirm" | "cancel" | null, rows: Array<[string, string]>) =>
  it.each(rows)(`%s: "%s" → ${answer}`, (lang, said) => expect(yesNoAnswer(said, lang)).toBe(answer))

describe("a yes is only a yes", () => {
  each("confirm", [
    ["en", "yes"], ["en", "Yes, please."], ["en", "yes, go ahead"], ["en", "Sure, please do it."], ["en", "ok do it"], ["en", "ok"], ["en", "yes thanks"], ["en", "no problem, go ahead"],
    ["en", "go ahead and confirm this, we want to make sure that this works"], ["en", "Yes, that’s right"],
    ["fr", "Oui, vas-y s'il te plaît"], ["fr", "D’accord"], ["de", "Ja, mach es bitte"], ["es", "Sí, adelante"], ["es", "vale"], ["pt", "sim, pode fazer"], ["nl", "ja, doe maar"],
    ["tr", "evet, onayla lütfen"], ["id", "ya, lanjutkan"], ["ru", "Да, давай"], ["ar", "نعم، نفذ"], ["ar", "لا مشكلة"], ["hi", "हाँ, कर दो"], ["zh", "没问题，确认吧"], ["zh", "好的"], ["zh", "可以"],
    ["ja", "はい、お願いします"], ["ko", "네, 진행해주세요"], ["ja", "yes"],
  ])
  each("cancel", [
    ["en", "no"], ["en", "no thanks"], ["en", "don't do it"], ["en", "Do not send it"], ["en", "no, don't confirm"], ["en", "ok stop"],
    ["fr", "non merci"], ["de", "nein, lass es"], ["es", "No, cancélalo"], ["es", "para"], ["pt", "não, deixa"], ["nl", "nee, laat maar"], ["tr", "hayır, vazgeç"], ["id", "tidak jadi"],
    ["ru", "нет, не надо"], ["ar", "لا شكرا"], ["hi", "नहीं, मत करो"], ["zh", "不用了"], ["ja", "いいえ、やめてください"], ["ko", "아니요 취소해주세요"],
  ])
})

describe("anything else goes to the model, and never runs a card", () => {
  each(null, [
    // Each ran a card, or dropped one, in the 24 Dec re-audit or the voice run.
    ["en", "Ok, list my Umbrella stakes first"], ["en", "ok thanks"], ["en", "yes, half of it"], ["en", "Sure, borrow more against my LP"], ["en", "Okay wait a second"],
    ["en", "Okay use DAI in place of GHO"], ["en", "Okay can you walk me through the risk"], ["en", "Sure let me think about it first"], ["en", "yes but make it 1.5 instead"],
    ["en", "I don't know yet"], ["en", "don't stop"], ["en", "No I meant the deposit rate not the borrow rate"], ["en", "yes and"], ["en", "yes, can you"], ["en", "yes?"], ["en", "not yet"],
    ["en", "confirm my balance"], ["en", "stop the loop on my WETH position"], ["en", ""],
    ["zh", "可以告诉我USDC的借款利率吗？"], ["zh", "可以告诉我借款利率吗"], ["zh", "好的，但是先等一下"], ["zh", "不要停"],
    ["de", "ja, zeig mir zuerst die Zinsen"], ["de", "ja, aber warte"], ["de", "noch nicht"], ["es", "claro, muéstrame mis depósitos"], ["es", "Para GHO cuál es la tasa"], ["es", "sí, espera un momento"],
    ["pt", "sim, mas espera"], ["pt", "para GHO qual é a taxa"], ["fr", "oui, mais attends"], ["fr", "oui, quel est le taux"], ["nl", "ja, maar wacht even"], ["nl", "ja, wat kost het"],
    ["tr", "evet ama bekle"], ["id", "ya, tapi tunggu"], ["ru", "да, но подожди"], ["ru", "да, какая ставка"], ["ar", "نعم ولكن انتظر"], ["ar", "نعم، ما هو السعر؟"], ["hi", "हाँ लेकिन रुको ज़रा बताओ"],
    ["ja", "はい、でも待って"], ["ja", "はい、金利を教えて"], ["ko", "네 그런데 잠깐만요"], ["ko", "네트워크 알려줘"], ["ko", "예치해줘"],
  ])

  it("reads a yes in any language when the app's is not known", () => {
    expect(yesNoAnyLanguage("sí, hazlo")).toBe("confirm")
    expect(yesNoAnyLanguage("はい")).toBe("confirm")
    expect(yesNoAnyLanguage("nein danke")).toBe("cancel")
    expect(yesNoAnyLanguage("sí, hazlo", "en")).toBe("confirm")
    expect(yesNoAnyLanguage("gas")).toBeNull()
    expect(yesNoAnyLanguage("Ok, list my stakes first")).toBeNull()
  })
})
