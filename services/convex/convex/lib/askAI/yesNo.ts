// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Whether a reply to a pending action card is a yes or a no, in the app's 14 languages.
 *
 * A yes moves tokens, so a reply counts only when EVERY word of it belongs to an answer: a yes or a no, and the small
 * words around one ("please", "now", "it"). One word outside these lists makes it a new message for the model. Lists
 * of what is not an answer ("but", "what", "?") always missed some: "Ok, list my Umbrella stakes first" ran a
 * 1,250.75 USDT deposit, and "可以告诉我USDC的借款利率吗" a 20 GHO one.
 */

type Phrases = {
  /** A clear yes. */
  yes: string[]
  no: string[]
  /** A yes only on its own ("ok"): with thanks it closes the talk ("ok thanks"). */
  soft?: string[]
  /** Words an answer may hold without changing it. */
  filler?: string[]
  /** Words a sentence goes on from: ending on one, it was cut short ("yes and"), so it is no answer yet. */
  open?: string[]
  thanks?: string[]
  /** Read whole, never as an answer ("don't stop" holds two words that say no). */
  neither?: string[]
}

const PHRASES: Record<string, Phrases> = {
  en: {
    yes: [
      "yes", "yeah", "yep", "yup", "yes sir", "confirm", "confirmed", "i confirm", "proceed", "approve", "approved", "execute", "submit", "do it", "do that", "do this",
      "go ahead", "go for it", "go on", "send it", "run it", "sign it", "make it happen", "let's do it", "lets do it", "let's do this", "let's go", "lets go", "please do",
      "sounds good", "looks good", "that's right", "that's correct", "correct", "absolutely", "definitely", "of course", "sure thing", "good to go", "i agree", "agreed",
    ],
    soft: ["ok", "okay", "alright", "all right", "sure", "fine", "that's fine", "no problem", "send", "run"],
    no: [
      "no", "nope", "nah", "cancel", "cancelled", "stop", "abort", "never mind", "nevermind", "don't", "dont", "do not", "forget it", "forget that", "drop it", "not now",
      "no way", "leave it", "scrap it", "skip it", "i changed my mind", "changed my mind",
    ],
    filler: [
      "please", "now", "it", "this", "that", "them", "card", "action", "transaction", "then", "for me", "right now", "right away", "you can", "you may",
      "make sure", "it works", "that this works", "this works", "that it works", "well", "um", "uh", "oh", "hey", "all", "yes", "avana", "i'm sure", "i am sure", "do", "with it",
    ],
    open: ["and", "so", "to", "i", "we", "you", "the", "just", "can you", "could you", "will you", "would you", "i want to", "i'd like to", "we want to", "i want", "we want"],
    thanks: ["thanks", "thank you", "thx", "cheers"],
    neither: ["don't stop", "dont stop", "do not stop", "don't cancel", "dont cancel", "do not cancel", "no no", "not yet"],
  },
  zh: {
    yes: ["是", "是的", "好", "好的", "好啊", "好吧", "确认", "確認", "确定", "確定", "可以", "可以的", "行", "对", "對", "没问题", "沒問題", "同意", "执行", "執行", "继续", "繼續", "开始吧", "开始", "没错", "就这样", "照做", "来吧", "嗯", "要"],
    no: ["不", "不要", "不是", "不行", "不用", "不用了", "取消", "算了", "停", "停止", "别", "別", "先不要", "不要了", "不了"],
    filler: ["请", "請", "吧", "了", "啊", "哦", "呀", "它", "这个", "這個", "这笔", "帮我", "幫我", "现在", "就", "那", "那就", "我", "操作", "交易", "执行它"],
    thanks: ["谢谢", "謝謝", "多谢"],
    neither: ["不要停", "别停", "不要取消", "别取消", "还没"],
  },
  es: {
    yes: ["sí", "si", "vale", "claro", "claro que sí", "confirmar", "confirmo", "confirma", "confírmalo", "confirmado", "hazlo", "adelante", "de acuerdo", "perfecto", "dale", "correcto", "procede", "ejecútalo", "envíalo", "por supuesto", "está bien", "sin problema"],
    no: ["no", "cancelar", "cancela", "cancélalo", "para", "detente", "olvídalo", "déjalo", "no lo hagas", "mejor no"],
    filler: ["por favor", "ahora", "ya", "lo", "la", "esto", "eso", "pues", "entonces", "señor", "todo", "ahora mismo", "la operación", "la acción"],
    open: ["y", "que", "el"],
    thanks: ["gracias", "muchas gracias"],
    neither: ["no pares", "no canceles", "no lo canceles", "todavía no", "aún no"],
  },
  ar: {
    yes: ["نعم", "أجل", "اجل", "حسنا", "حسناً", "حسنًا", "تأكيد", "أكد", "اكد", "أؤكد", "موافق", "تمام", "أوافق", "نفذ", "نفّذ", "تفضل", "طبعا", "طبعاً", "بالتأكيد", "صحيح", "ماشي", "لا مشكلة", "افعل ذلك", "افعلها"],
    no: ["لا", "إلغاء", "الغاء", "ألغ", "ألغها", "توقف", "كلا", "انس الأمر", "لا تفعل"],
    filler: ["من فضلك", "لو سمحت", "الآن", "الان", "ذلك", "هذا", "هذه", "العملية", "يا", "إذن"],
    open: ["و", "أن"],
    thanks: ["شكرا", "شكراً", "شكرًا"],
    neither: ["لا تتوقف", "ليس بعد", "لا تلغ"],
  },
  de: {
    yes: ["ja", "jawohl", "ja genau", "genau", "bestätigen", "bestätige", "bestätigt", "ich bestätige", "mach es", "mach das", "mach mal", "los", "los geht's", "leg los", "einverstanden", "in ordnung", "passt", "klar", "na klar", "gerne", "gern", "ausführen", "führ es aus", "führe es aus", "weiter", "richtig", "natürlich", "kein problem", "perfekt", "sicher"],
    no: ["nein", "nee", "abbrechen", "brich ab", "stopp", "stop", "lass es", "lass das", "vergiss es", "lieber nicht", "nicht", "nicht jetzt"],
    filler: ["bitte", "jetzt", "es", "das", "dann", "mal", "sofort", "die aktion", "die transaktion", "doch", "so", "einfach"],
    open: ["und", "ich", "die"],
    thanks: ["danke", "danke schön", "vielen dank"],
    neither: ["noch nicht", "nicht abbrechen", "nicht stoppen"],
  },
  hi: {
    yes: ["हाँ", "हां", "हा", "जी हाँ", "जी हां", "जी", "ठीक है", "ठीक", "पुष्टि करें", "पुष्टि करो", "पुष्टि", "करो", "कर दो", "कर दीजिए", "करें", "आगे बढ़ो", "आगे बढ़ें", "बिल्कुल", "सही है", "सही", "अच्छा", "कोई बात नहीं"],
    no: ["नहीं", "नही", "ना", "रद्द करें", "रद्द करो", "रद्द कर दो", "रद्द", "रुको", "रुकें", "मत करो", "रहने दो", "मत"],
    filler: ["कृपया", "अभी", "इसे", "यह", "ये", "तो", "अब", "प्लीज"],
    open: ["और"],
    thanks: ["धन्यवाद", "शुक्रिया"],
    neither: ["मत रुको", "अभी नहीं"],
  },
  tr: {
    yes: ["evet", "tamam", "olur", "onayla", "onaylıyorum", "onaylıyorum bunu", "yap", "yapalım", "devam et", "devam", "hadi", "tabii", "tabii ki", "elbette", "kabul", "kabul ediyorum", "gönder", "sorun değil", "doğru", "peki"],
    no: ["hayır", "hayir", "yok", "iptal", "iptal et", "vazgeç", "vazgeçtim", "dur", "durdur", "yapma", "boş ver", "gerek yok", "istemiyorum"],
    filler: ["lütfen", "şimdi", "bunu", "onu", "hemen", "o zaman", "işlemi"],
    open: ["ve"],
    thanks: ["teşekkürler", "teşekkür ederim", "sağ ol"],
    neither: ["durma", "iptal etme", "henüz değil"],
  },
  nl: {
    yes: ["ja", "jazeker", "oké", "oke", "prima", "bevestig", "bevestigen", "ik bevestig", "doe maar", "doe het", "doe dat", "ga door", "ga je gang", "ga maar", "akkoord", "is goed", "goed", "zeker", "natuurlijk", "klopt", "geen probleem", "voer uit", "voer het uit"],
    no: ["nee", "annuleer", "annuleren", "stop", "laat maar", "niet doen", "niet", "toch niet", "vergeet het"],
    filler: ["alsjeblieft", "graag", "nu", "het", "dat", "dit", "dan", "maar", "meteen", "even", "de actie", "de transactie"],
    open: ["en", "ik", "de"],
    thanks: ["bedankt", "dank je", "dank je wel", "dankjewel"],
    neither: ["nog niet", "niet stoppen", "niet annuleren"],
  },
  fr: {
    yes: ["oui", "ouais", "d'accord", "daccord", "confirmer", "confirme", "confirmez", "je confirme", "vas-y", "vas y", "allez-y", "allez y", "allons-y", "bien sûr", "c'est bon", "c'est parti", "parfait", "fais-le", "fais le", "faites-le", "exécute", "envoie", "exact", "correct", "pas de problème", "pas de souci", "ça marche", "ça me va", "entendu", "volontiers"],
    no: ["non", "annuler", "annule", "annulez", "arrête", "arrêtez", "stop", "laisse tomber", "ne fais pas ça", "pas maintenant", "oublie", "oublie ça"],
    filler: ["s'il te plaît", "s'il vous plaît", "stp", "svp", "maintenant", "ça", "cela", "le", "la", "tout de suite", "alors", "bon", "l'action", "la transaction", "donc"],
    open: ["et", "que", "je"],
    thanks: ["merci", "merci beaucoup"],
    neither: ["pas encore", "n'arrête pas", "n'annule pas", "ne t'arrête pas"],
  },
  id: {
    yes: ["ya", "iya", "oke", "baik", "baiklah", "konfirmasi", "saya konfirmasi", "lakukan", "setuju", "lanjut", "lanjutkan", "silakan", "tentu", "betul", "benar", "boleh", "jalankan", "kirim", "tidak masalah"],
    no: ["tidak", "nggak", "enggak", "gak", "ga", "batal", "batalkan", "berhenti", "jangan", "tidak jadi", "nggak jadi", "lupakan", "tidak usah"],
    filler: ["tolong", "sekarang", "itu", "ini", "saja", "dong", "deh", "kalau begitu", "aja"],
    open: ["dan", "saya"],
    thanks: ["terima kasih", "makasih"],
    neither: ["jangan berhenti", "jangan batalkan", "belum"],
  },
  ja: {
    yes: ["はい", "うん", "ええ", "お願いします", "お願い", "確認", "確認します", "確定", "実行", "実行して", "実行してください", "オーケー", "進めて", "進めてください", "続けて", "いいよ", "いいです", "いいですよ", "大丈夫", "大丈夫です", "了解", "了解です", "もちろん", "やって", "やってください", "その通り", "問題ない", "問題ありません", "問題ないです"],
    no: ["いいえ", "いや", "キャンセル", "キャンセルして", "キャンセルしてください", "やめて", "やめてください", "やめる", "やめます", "中止", "中止して", "だめ", "やっぱりやめる", "結構です", "ストップ", "止めて"],
    filler: ["それ", "それで", "これ", "これで", "じゃあ", "では", "今", "すぐ", "を", "で", "ね", "よ"],
    thanks: ["ありがとう", "ありがとうございます"],
    neither: ["やめないで", "まだ", "止めないで"],
  },
  ko: {
    yes: ["네", "예", "응", "좋아", "좋아요", "좋습니다", "확인", "확인해", "확인해줘", "확인해주세요", "진행", "진행해", "진행해줘", "진행해주세요", "해줘", "해주세요", "해", "하세요", "실행", "실행해", "실행해줘", "실행해주세요", "그래", "그래요", "맞아", "맞아요", "물론", "물론이죠", "계속", "계속해", "계속해줘", "문제없어", "문제 없어요", "승인", "오케이", "알겠어"],
    no: ["아니", "아니요", "아니오", "아뇨", "취소", "취소해", "취소해줘", "취소해주세요", "그만", "그만해", "됐어", "됐어요", "하지 마", "하지마", "하지 마세요", "멈춰", "안 해", "안할래", "필요 없어"],
    filler: ["그거", "이거", "지금", "바로", "그럼", "좀", "제발", "부탁해", "부탁해요", "부탁합니다"],
    thanks: ["고마워", "고마워요", "감사합니다"],
    neither: ["멈추지 마", "취소하지 마", "아직"],
  },
  pt: {
    yes: ["sim", "claro", "claro que sim", "confirmar", "confirmo", "confirma", "confirme", "pode", "pode ser", "pode fazer", "faça", "faz", "faz isso", "faça isso", "vai", "vai em frente", "vá em frente", "perfeito", "certo", "está bem", "tá bom", "beleza", "de acordo", "com certeza", "isso mesmo", "prossiga", "envia", "execute", "sem problema", "manda ver"],
    no: ["não", "nao", "cancelar", "cancela", "cancele", "para", "pare", "deixa", "deixa pra lá", "esquece", "não faça isso", "melhor não"],
    filler: ["por favor", "agora", "isso", "isto", "então", "já", "agora mesmo", "a ação", "a transação", "tudo"],
    open: ["e", "que", "a", "o"],
    thanks: ["obrigado", "obrigada", "valeu"],
    neither: ["ainda não", "não pare", "não cancele"],
  },
  ru: {
    yes: ["да", "ага", "хорошо", "ладно", "подтверждаю", "подтвердить", "подтверди", "давай", "давайте", "делай", "сделай", "сделай это", "выполняй", "выполни", "вперёд", "вперед", "конечно", "согласен", "согласна", "верно", "правильно", "продолжай", "отправляй", "поехали", "окей", "ок", "без проблем"],
    no: ["нет", "отмена", "отмени", "отменить", "отмените", "стоп", "не надо", "не нужно", "остановись", "не делай", "не делай этого", "передумал", "передумала", "забудь", "хватит"],
    filler: ["пожалуйста", "сейчас", "это", "тогда", "прямо сейчас", "ну", "операцию", "действие"],
    open: ["и", "я"],
    thanks: ["спасибо"],
    neither: ["ещё нет", "еще нет", "не отменяй", "не останавливайся", "пока нет"],
  },
}

type Kind = "yes" | "soft" | "no" | "filler" | "open" | "thanks" | "neither"
type Entry = { text: string; kind: Kind }

/** One spelling for the same words: lower case, one apostrophe, no punctuation, single spaces. */
function clean(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc`´]/g, "'")
    .replace(/[.!,;:¡¿。！，、；：…،؛।"“”„«»()\u2013\u2014]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Scripts written without spaces (or, Korean, with endings joined on): a phrase may end anywhere in them. */
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const WORD_CHAR = /[\p{L}\p{M}\p{N}']/u

const cached = new Map<string, Entry[]>()
/** A language's phrases and English's, longest first ("не надо" before "не"); the language's own meaning wins. */
function entriesFor(base: string): Entry[] {
  const known = cached.get(base)
  if (known) return known
  const byText = new Map<string, Kind>()
  for (const lists of base === "en" ? [PHRASES.en!] : [PHRASES[base], PHRASES.en]) {
    if (!lists) continue
    for (const kind of ["neither", "yes", "soft", "no", "thanks", "filler", "open"] as const)
      for (const phrase of lists[kind] ?? []) {
        const text = clean(phrase)
        if (text && !byText.has(text)) byText.set(text, kind)
      }
  }
  const entries = [...byText].map(([text, kind]) => ({ text, kind })).sort((a, b) => b.text.length - a.text.length)
  cached.set(base, entries)
  return entries
}

/** A reply's words as a run of known phrases, or null when any part of it is not one. */
function phrasesOf(said: string, base: string): Kind[] | null {
  const kinds: Kind[] = []
  let rest = said
  while (rest) {
    const hit = entriesFor(base).find(({ text }) => {
      if (!rest.startsWith(text)) return false
      const next = rest[text.length]
      return next === undefined || !WORD_CHAR.test(next) || (JOINED.test(text[text.length - 1]!) && JOINED.test(next))
    })
    if (!hit) return null
    kinds.push(hit.kind)
    rest = rest.slice(hit.text.length).trimStart()
  }
  return kinds
}

/** The longest answer: past it a run of yes words is someone talking, not answering. */
const MAX_PHRASES = 14

/**
 * "confirm", "cancel" or null for a typed or spoken reply, in the app's language or English. Null is a message for the
 * model: a question, a change ("yes but make it 5"), a request beside the yes, or a sentence cut short.
 */
export function yesNoAnswer(text: string, htmlLang?: string | null): "confirm" | "cancel" | null {
  if (/[?？؟\p{N}$€£¥%]/u.test(text)) return null
  const base = (htmlLang ?? "en").toLowerCase().split("-")[0]!
  const kinds = phrasesOf(clean(text), base)
  if (!kinds?.length || kinds.length > MAX_PHRASES || kinds.includes("neither") || kinds[kinds.length - 1] === "open") return null
  // A "no" anywhere wins over a "yes" ("no, don't confirm").
  if (kinds.includes("no")) return "cancel"
  if (kinds.includes("yes")) return "confirm"
  return kinds.includes("soft") && !kinds.includes("thanks") ? "confirm" : null
}

/**
 * A yes or no in any of the app's languages, the app's own (`htmlLang`) read first. A chat is not always in the app's
 * language: "sí, hazlo" to a card explained in Spanish, with the app in English, ran nothing (24 Dec live check).
 */
export function yesNoAnyLanguage(text: string, htmlLang?: string | null): "confirm" | "cancel" | null {
  const own = (htmlLang ?? "en").toLowerCase().split("-")[0]!
  for (const base of [own, "en", ...Object.keys(PHRASES)]) {
    const answer = yesNoAnswer(text, base)
    if (answer) return answer
  }
  return null
}
