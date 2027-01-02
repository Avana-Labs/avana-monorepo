import { describe, expect, it } from "vitest"
import {
  currencyForLanguage,
  detectAppLanguage,
  followUpChip,
  nameFromReply,
  offerReply,
  personalPlan,
  savedPersonalParts,
  type PersonalState,
} from "../../convex/lib/askAI/personalTouch"

const NOW = 1_800_000_000_000
const fresh = (over: Partial<PersonalState> = {}): PersonalState => ({
  asker: { language: "EN", currency: "USD", region: "en-US" },
  canSaveName: true,
  named: true,
  nameDeclined: false,
  offered: [],
  languageDeclined: false,
  nameAsked: false,
  messages: 1,
  ...over,
})

describe("the language a message is written in", () => {
  it.each([
    ["ステーブルコインの金利はいくらですか", "JA"],
    ["내 포지션을 보여줘", "KO"],
    ["我的借款利率是多少", "ZH"],
    ["我的借款利率是多少？這個價格對嗎", "ZH_TW"],
    ["मेरा उधार कितना है", "HI"],
    ["আমার ঋণ কত", "BN"],
    ["ما هو سعر الفائدة على قرضي", "AR"],
    ["نرخ بهره وام من چقدر است", "FA"],
    ["میرا قرض کتنا ہے", "UR"],
    ["מה הריבית על ההלוואה שלי", "HE"],
    ["อัตราดอกเบี้ยของฉันเท่าไหร่", "TH"],
    ["ອັດຕາດອກເບ້ຍຂອງຂ້ອຍ", "LO"],
    ["ငါ့ချေးငွေ ဘယ်လောက်လဲ", "MY"],
    ["මගේ ණය කීයද", "SI"],
    ["Какая ставка по моему займу", "RU"],
    ["Яка ставка за моєю позикою і скільки", "UK"],
    ["Менің қарызым қанша", "KK"],
    ["Менин карызым канча өлчөмдө", "KY"],
    ["Quel est le taux de mon emprunt ?", "FR"],
    ["¿Cuánto puedo pedir prestado con mi depósito?", "ES"],
    ["Quanto posso pegar emprestado com o meu depósito?", "PT"],
    ["Wie viel kann ich mit meiner Einlage leihen?", "DE"],
    ["Quanto posso prendere in prestito con il mio deposito?", "IT"],
    ["Hoeveel kan ik lenen met mijn storting?", "NL"],
    ["Ile mogę pożyczyć na mój depozyt?", "PL"],
    ["Teminatımla ne kadar borç alabilirim?", "TR"],
    ["Berapa yang bisa saya pinjam dengan deposit saya?", "ID"],
    ["Ninaweza kukopa kiasi gani na amana yangu?", "SW"],
    ["Tôi có thể vay bao nhiêu với khoản gửi của tôi?", "VI"],
    ["Mənim depozitimlə nə qədər borc ala bilərəm?", "AZ"],
    ["What can I borrow against my deposit?", "EN"],
  ])("%s reads as %s", (text, code) => {
    expect(detectAppLanguage(text)).toBe(code)
  })

  it.each(["ok", "GHO?", "Tomas", "USDC APY", "0x1234567890abcdef1234", "yes"])("%s is too short to tell", (text) => {
    expect(detectAppLanguage(text)).toBeUndefined()
  })
})

describe("the currency a language switch shows", () => {
  it("pairs a language with the currency where it is spoken most", () => {
    expect(currencyForLanguage("JA", { currency: "USD" })).toBe("JPY")
    expect(currencyForLanguage("FR", { currency: "USD" })).toBe("EUR")
    expect(currencyForLanguage("KO", {})).toBe("KRW")
  })

  it("takes the browser's region when it speaks that language", () => {
    expect(currencyForLanguage("ES", { region: "es-AR", currency: "USD" })).toBe("ARS")
    expect(currencyForLanguage("ES", { region: "es-ES", currency: "USD" })).toBe("EUR")
    expect(currencyForLanguage("PT", { region: "pt-PT", currency: "USD" })).toBe("EUR")
    expect(currencyForLanguage("FR", { region: "fr-CA", currency: "USD" })).toBe("CAD")
    // An English browser in Mexico says nothing about a Spanish speaker's country.
    expect(currencyForLanguage("ES", { region: "en-MX", currency: "USD" })).toBe("MXN")
    // English in the US stays on dollars: nothing to switch.
    expect(currencyForLanguage("EN", { region: "en-US", currency: "USD" })).toBeUndefined()
    expect(currencyForLanguage("EN", { region: "en-GB", currency: "USD" })).toBe("GBP")
  })

  it("leaves a currency the person picked", () => {
    expect(currencyForLanguage("JA", { currency: "EUR" })).toBeUndefined()
  })

  it("offers only currencies the app has", () => {
    // Iran's rial is not among the app's currencies; Persian in Afghanistan shows the afghani.
    expect(currencyForLanguage("FA", { currency: "USD" })).toBeUndefined()
    expect(currencyForLanguage("FA", { region: "fa-AF", currency: "USD" })).toBe("AFN")
    expect(currencyForLanguage("ES", { region: "es-VE", currency: "USD" })).toBe("MXN")
  })
})

describe("a reply to Ask AI's own offer", () => {
  it.each(["yes", "Yes!", "はい", "oui", "sí", "ja", "네", "是的", "да", "evet", "ya", "ok", "ndiyo", "tak", "כן", "có", "ใช่"])("%s is a yes", (text) => {
    expect(offerReply(text)).toBe("confirm")
  })

  it.each(["no", "いいえ", "non", "nein", "아니요", "нет", "hayır", "tidak", "hapana", "לא", "nie"])("%s is a no", (text) => {
    expect(offerReply(text)).toBe("cancel")
  })

  it("the chip's own words are a yes", () => {
    expect(offerReply("はい、日本語に切り替えて", "はい、日本語に切り替えて")).toBe("confirm")
    expect(offerReply("はい、日本語に切り替えて。", "はい、日本語に切り替えて")).toBe("confirm")
  })

  it("a new question is no reply", () => {
    expect(offerReply("What is the GHO rate?")).toBeNull()
  })

  // Spoken replies run longer than a chip: a yes that names the offered language, or a no that asks nothing else.
  it("reads a longer spoken yes or no to the offer", () => {
    const chip = "Oui, passe en français"
    expect(offerReply("Oui, passe l'application en français.", chip)).toBe("confirm")
    expect(offerReply("Sí, cambia la aplicación a español por favor", "Sí, cambia a español")).toBe("confirm")
    expect(offerReply("Non merci, je préfère garder l'anglais.", chip)).toBe("cancel")
    expect(offerReply("Non, quel est le taux du GHO aujourd'hui ?", chip)).toBeNull()
    expect(offerReply("Oui, et combien coûte un emprunt de GHO sur Avana aujourd'hui ?", chip)).toBeNull()
  })
})

describe("a name in a reply", () => {
  it.each([
    ["Tomas", "Tomas"],
    ["my name is maria", "Maria"],
    ["Call me Sam.", "Sam"],
    ["je m'appelle Élodie", "Élodie"],
    ["Me llamo Carlos", "Carlos"],
    ["Ich heiße Jonas", "Jonas"],
    ["私の名前は太郎です", "太郎"],
    ["太郎です", "太郎"],
    ["제 이름은 민준입니다", "민준"],
    ["我叫小明", "小明"],
    ["Меня зовут Иван", "Иван"],
    ["Anna Maria Lopez", undefined],
    ["Alexandrina", "Alexandrin"],
  ])("%s gives %s", (text, name) => {
    expect(nameFromReply(text)).toBe(name)
  })

  it.each(["no", "skip", "later", "What is GHO?", "GHO APY", "show positions", "yes", "ok", "hi", "12345", "maybe"])("%s is no name", (text) => {
    expect(nameFromReply(text)).toBeUndefined()
  })
})

describe("the language offer", () => {
  it("offers once, in their language, with the language's currency", () => {
    const plan = personalPlan("ステーブルコインの金利はいくらですか", fresh(), NOW)
    expect(plan.parts).toEqual({ languageOffer: { language: "JA", currency: "JPY" } })
    expect(plan.reply).toBe(false)
    expect(plan.note).toMatch(/Japanese/)
    expect(plan.note).toMatch(/JPY/)
    expect(plan.note).toMatch(/→/)
  })

  it("is not offered again in the chat for the same language", () => {
    expect(personalPlan("ステーブルコインの金利はいくらですか", fresh({ offered: ["JA"] }), NOW).parts).toEqual({})
  })

  it("is never offered in the chat after a no", () => {
    expect(personalPlan("Quel est le taux de mon emprunt ?", fresh({ offered: ["JA"], languageDeclined: true }), NOW).parts).toEqual({})
  })

  it("is not offered for the language the app already shows", () => {
    expect(personalPlan("ステーブルコインの金利はいくらですか", fresh({ asker: { language: "JA", currency: "JPY" } }), NOW).parts).toEqual({})
    expect(personalPlan("What can I borrow against my deposit?", fresh(), NOW).parts).toEqual({})
  })

  it("is not offered for a language the app does not have", () => {
    // Greek is not one of the app's languages.
    expect(personalPlan("Πόσο μπορώ να δανειστώ με την κατάθεσή μου;", fresh(), NOW).parts).toEqual({})
    expect(personalPlan("Kiasi gani", fresh({ asker: undefined }), NOW).parts).toEqual({})
  })

  it("keeps a currency the person picked and switches only the language", () => {
    const plan = personalPlan("ステーブルコインの金利はいくらですか", fresh({ asker: { language: "EN", currency: "EUR" } }), NOW)
    expect(plan.parts).toEqual({ languageOffer: { language: "JA" } })
    expect(plan.note).not.toMatch(/amounts in/)
  })

  it("a typed yes switches the app, in any language", () => {
    const last = { languageOffer: { language: "JA" as const, currency: "JPY", chip: "はい、日本語に切り替えて" } }
    for (const yes of ["はい", "yes", "Oui"]) {
      const plan = personalPlan(yes, fresh({ offered: ["JA"], last }), NOW)
      expect(plan).toMatchObject({ reply: true, parts: { languageSwitch: { language: "JA", currency: "JPY", at: NOW } } })
      expect(plan.note).toMatch(/Japanese/)
    }
  })

  it("the chip's yes switches the app", () => {
    const last = { languageOffer: { language: "FR" as const, currency: "EUR", chip: "Oui, passer au français" } }
    expect(personalPlan("Oui, passer au français", fresh({ offered: ["FR"], last }), NOW).parts).toEqual({ languageSwitch: { language: "FR", currency: "EUR", at: NOW } })
  })

  it("a no keeps the language and closes the offer", () => {
    const last = { languageOffer: { language: "ES" as const, currency: "MXN" } }
    expect(personalPlan("no", fresh({ offered: ["ES"], last }), NOW)).toMatchObject({ reply: true, parts: { languageDeclined: true } })
  })

  it("a new question after the offer is answered as any other", () => {
    const last = { languageOffer: { language: "JA" as const, currency: "JPY" } }
    expect(personalPlan("GHOの金利は？", fresh({ offered: ["JA"], last }), NOW)).toEqual({ reply: false, parts: {} })
  })

  it("the chip is read off the answer, and the offer is dropped under an action card", () => {
    const plan = personalPlan("ステーブルコインの金利はいくらですか", fresh(), NOW)
    const answer = "USDC は 4.2% です。\n\n日本語で書かれていますね。Avana を日本語と円に切り替えましょうか？\n\n→ はい、日本語に切り替えて"
    expect(followUpChip(answer)).toBe("はい、日本語に切り替えて")
    expect(savedPersonalParts(plan, answer, false)).toEqual({ languageOffer: { language: "JA", currency: "JPY", chip: "はい、日本語に切り替えて" } })
    expect(savedPersonalParts(plan, answer, true)).toBeUndefined()
  })
})

describe("the name ask", () => {
  const unnamed = (over: Partial<PersonalState> = {}) => fresh({ named: false, ...over })

  it("is not asked before their second message", () => {
    expect(personalPlan("What can I borrow against my deposit?", unnamed({ messages: 1 }), NOW).parts).toEqual({})
  })

  it("is asked once, from their second message", () => {
    const plan = personalPlan("What can I borrow against my deposit?", unnamed({ messages: 2 }), NOW)
    expect(plan.parts).toEqual({ nameAsk: true })
    expect(plan.note).toMatch(/name/)
    expect(personalPlan("And the GHO rate?", unnamed({ messages: 3, nameAsked: true }), NOW).parts).toEqual({})
  })

  it("is never asked with the language offer: the offer comes first", () => {
    expect(personalPlan("ステーブルコインの金利はいくらですか", unnamed({ messages: 2 }), NOW).parts).toEqual({ languageOffer: { language: "JA", currency: "JPY" } })
    const afterSwitch = personalPlan("はい", unnamed({ messages: 3, offered: ["JA"], last: { languageOffer: { language: "JA", currency: "JPY" } } }), NOW)
    expect(afterSwitch.parts.nameAsk).toBeUndefined()
    expect(personalPlan("GHOの金利は？", unnamed({ messages: 4, offered: ["JA"], asker: { language: "JA" } }), NOW).parts).toEqual({ nameAsk: true })
  })

  it("is never asked when a name is set, after a no, or where no name can be kept", () => {
    expect(personalPlan("What can I borrow?", fresh({ messages: 5 }), NOW).parts).toEqual({})
    expect(personalPlan("What can I borrow?", unnamed({ messages: 5, nameDeclined: true }), NOW).parts).toEqual({})
    // A signed-out Sepolia tab has no profile to keep it in.
    expect(personalPlan("What can I borrow?", unnamed({ messages: 5, canSaveName: false }), NOW).parts).toEqual({})
  })

  it("a name in the reply is saved and confirmed by name", () => {
    const plan = personalPlan("My name is Tomas", unnamed({ messages: 3, nameAsked: true, last: { nameAsk: true } }), NOW)
    expect(plan).toMatchObject({ reply: true, parts: { nameSave: { name: "Tomas", at: NOW } } })
    expect(plan.note).toMatch(/Tomas/)
    expect(personalPlan("私の名前は太郎です", unnamed({ messages: 3, nameAsked: true, last: { nameAsk: true } }), NOW).parts).toEqual({ nameSave: { name: "太郎", at: NOW } })
  })

  it("a reply that is no name saves nothing and is answered as any other", () => {
    expect(personalPlan("What is the GHO rate?", unnamed({ messages: 3, nameAsked: true, last: { nameAsk: true } }), NOW)).toEqual({ reply: false, parts: {} })
  })

  it("a no is kept, so the wallet is not asked again", () => {
    for (const no of ["no", "no thanks", "skip", "いいえ", "non"])
      expect(personalPlan(no, unnamed({ messages: 3, nameAsked: true, last: { nameAsk: true } }), NOW)).toMatchObject({ reply: true, parts: { nameDeclined: true } })
  })
})
