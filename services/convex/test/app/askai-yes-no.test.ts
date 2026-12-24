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
    ["tr", "evet, onayla lütfen"], ["id", "ya, lanjutkan"], ["ru", "Да, давай"], ["ar", "نعم، نفذ"], ["hi", "हाँ, कर दो"], ["zh", "没问题，确认吧"], ["zh", "好的"], ["zh", "可以"],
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

  // The 24 Dec recheck: each of these ran a card, or was read the wrong way.
  each(null, [
    ["en", "Okay, um"], ["en", "ok so"], ["en", "yes so"], ["en", "okay hey"], ["en", "ok well"], ["en", "ok now"], ["en", "sounds good thanks"], ["en", "sure thing, thanks"], ["en", "yes later"], ["en", "yes just half"],
    ["es", "vale, gracias"], ["es", "ya"], ["es", "vale, entonces"], ["fr", "d'accord merci"], ["fr", "parfait merci"], ["fr", "bon alors"], ["de", "in Ordnung, danke"], ["de", "Passt, danke!"], ["de", "nicht sicher"], ["de", "ja aber"],
    ["nl", "ja, maar"], ["nl", "oké bedankt"], ["nl", "niet zeker"], ["tr", "tamam teşekkürler"], ["ru", "хорошо, спасибо"], ["ru", "да ладно"], ["zh", "好的，谢谢"], ["zh", "对了"], ["zh", "行了"], ["zh", "好了"],
    ["zh", "好不好"], ["zh", "行不行"], ["zh", "是不是"], ["zh", "不确定"], ["ko", "알겠어 고마워"], ["pt", "tá bom obrigado"], ["id", "baik terima kasih"], ["hi", "ठीक है धन्यवाद"], ["ar", "حسنا شكرا"], ["ja", "了解です、ありがとう"],
  ])
  each("confirm", [
    ["en", "ok go"], ["en", "yes continue"], ["en", "yea"], ["en", "yes 👍"], ["en", "do it now"], ["en", "ok please"], ["es", "sí, continúa"], ["fr", "oui, continuez"], ["hi", "करो ना"], ["hi", "कर दो ना"], ["de", "ok, mach es"], ["nl", "ja, doe het maar"], ["ko", "네 감사합니다"],
  ])
  each("cancel", [["en", "No, no, cancel it"], ["es", "no quiero"], ["ko", "아니요 괜찮아요"], ["ja", "いいえ、大丈夫です"], ["en", "no I don't want it"], ["pt", "claro que não"]])

  // The second 24 Dec recheck: a question, an "I see" or a cut-off sentence each ran a card, and a no in plain words did not drop one.
  each(null, [
    ["zh", "对吧"], ["zh", "是吧"], ["zh", "可以吧"], ["zh", "确定吧"], ["zh", "嗯"], ["en", "you sure"], ["en", "would you approve"], ["en", "just to confirm"], ["en", "can you confirm that this works"], ["en", "cool"], ["en", "great"], ["en", "perfect"],
    ["en", "oh ok"], ["en", "so that's correct"], ["en", "yes I want to"], ["ja", "いいよね"], ["ja", "問題ないよね"], ["ja", "了解です"], ["ja", "確認します"], ["ko", "알겠습니다"], ["hi", "अच्छा"], ["hi", "ठीक है ना"], ["nl", "maar goed"], ["fr", "entendu"],
    ["de", "genau"], ["tr", "peki"], ["ru", "верно"], ["ar", "لا مشكلة"], ["es", "no cancela"], ["pt", "não cancela"], ["ko", "취소하지 마세요"], ["ja", "キャンセルしないでください"],
  ])
  each("confirm", [
    ["en", "yes, loop it"], ["en", "yes, deposit it"], ["en", "yes pls"], ["en", "ok, swap it"], ["en", "can you confirm"], ["en", "Yes 🙂"], ["zh", "行吧"], ["ko", "네네"], ["nl", "ja hoor"], ["pt", "pode sim"],
  ])
  each("cancel", [
    ["en", "Actually no, I don't want that swap anymore"], ["en", "cancel that swap"], ["en", "cancel the swap"], ["en", "no, forget the swap"], ["en", "absolutely not"], ["en", "n"], ["es", "no, cancela"], ["es", "ya no quiero ese swap"],
    ["fr", "bien sûr que non"], ["de", "auf keinen Fall"], ["ja", "実行しないで"], ["zh", "不可以"], ["tr", "şimdi değil"], ["ru", "ни в коем случае"],
  ])

  it("never takes a small word of one language for a yes in another", () => {
    for (const said of ["ok so", "yes so", "Okay, um", "ja, maar", "Passt, danke!", "对了", "vale, gracias", "хорошо, спасибо", "nicht sicher", "ya"]) expect(yesNoAnyLanguage(said, "en")).toBeNull()
    for (const said of ["ok mach es", "ja, bevestig", "oui, continuez", "да, подтверждаю", "はい、実行してください", "네 진행해주세요"]) expect(yesNoAnyLanguage(said, "en")).toBe("confirm")
  })

  it("reads a yes in any language when the app's is not known", () => {
    expect(yesNoAnyLanguage("sí, hazlo")).toBe("confirm")
    expect(yesNoAnyLanguage("はい")).toBe("confirm")
    expect(yesNoAnyLanguage("nein danke")).toBe("cancel")
    expect(yesNoAnyLanguage("sí, hazlo", "en")).toBe("confirm")
    expect(yesNoAnyLanguage("gas")).toBeNull()
    expect(yesNoAnyLanguage("Ok, list my stakes first")).toBeNull()
  })
})
