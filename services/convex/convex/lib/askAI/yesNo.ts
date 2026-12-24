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
  /** A clear yes: the words a person uses to say "do it", and nothing else. */
  yes: string[]
  no: string[]
  /** "Ok": a yes only when it is the whole reply. Never "I see", "great" or "right?", which people say while reading on. */
  soft: string[]
  /** Words a yes or a no may hold without changing it. They answer nothing alone ("perfect", "correct", "understood"). */
  filler?: string[]
  /** Politeness, which leaves even an "ok" as it was ("ok please"). */
  please?: string[]
  /** "Then", "now": after a lone yes the sentence is still going on ("ok, now"); after a whole one it is over ("do it now"). */
  pause?: string[]
  /** Words of a longer sentence ("you", "would you", "just", "but"): with one of them a yes is no answer ("you sure"). */
  open?: string[]
  /** "Um", "oh": a yes may start with one, and never end on it. */
  interj?: string[]
  /** What the card does ("the swap", "deposit it"): beside a yes or a no it only names it. */
  names?: string[]
  thanks?: string[]
  /** Read whole, never as an answer ("don't stop" holds two words that say no). */
  neither?: string[]
}

/** "Yes, deposit it", "cancel the swap", "I don't want that loan". */
const EN_ACTIONS = ["deposit", "supply", "lend", "borrow", "repay", "swap", "loop", "pledge", "stake", "unstake", "withdraw", "close", "collect", "claim"]

const PHRASES: Record<string, Phrases> = {
  en: {
    yes: ["yes", "yeah", "yep", "yup", "yess", "yes sir", "yea", "y", "confirm", "i confirm", "please confirm", "can you confirm", "can you confirm it", "can you confirm this", "i approve", "i agree", "i do", "yes i do", "proceed", "approve", "execute", "submit", "do it", "do that", "do this", "go ahead", "go ahead and do it", "go ahead and confirm", "go ahead and confirm it", "go ahead and confirm this", "go ahead and run it", "go for it", "send it", "run it", "sign it", "make it happen", "let's do it", "lets do it", "let's do this", "let's go", "lets go", "please do", "absolutely", "definitely", "ok go", "go", "continue", "approve it", "confirm it", "do it now", "of course", "i want to confirm", "i want to proceed", "i want to do it", "i'd like to confirm", "i'd like to proceed", "yes i'm sure", "yes i am sure"],
    soft: ["ok", "okay", "alright", "all right", "sure", "fine", "that's fine", "send", "run", "sounds good", "looks good", "agreed", "good to go", "sure thing", "approved", "confirmed", "👍", "👌", "✅"],
    no: ["no", "n", "nope", "nah", "never", "cancel", "cancelled", "stop", "abort", "never mind", "nevermind", "don't", "dont", "do not", "forget it", "forget that", "forget", "drop it", "drop", "not now", "no way", "leave it", "scrap it", "scrap", "skip it", "skip", "i changed my mind", "changed my mind", "stop it", "cancel it", "wait no", "👎", "❌", "i don't want it", "i don't want to", "i don't want", "i dont want", "i do not want it", "i do not want to", "i do not want", "forget about it", "forget about", "don't want it", "don't want", "absolutely not", "definitely not", "of course not", "certainly not", "i'd rather not", "rather not", "let's not"],
    filler: ["it", "this", "them", "card", "action", "transaction", "for me", "right now", "right away", "you can", "you may", "avana", "i'm sure", "i am sure", "i want it", "go on", "no problem", "that's right", "that's correct", "correct", "perfect", "great", "cool", "all good", "that's ok", "we want to make sure that this works", "to make sure it works"],
    please: ["please", "pls", "plz"],
    pause: ["then", "now", "that"],
    open: ["and", "so", "to", "i", "we", "you", "just", "can you", "could you", "will you", "would you", "i want to", "i'd like to", "we want to", "i want", "we want", "like", "but"],
    interj: ["um", "uh", "erm", "er", "hmm", "hm", "well", "oh", "hey", "actually", "wait"],
    names: ["the", "anymore", "any more", "order", "request", "trade", "deal", "loan", "staking", "withdrawal", "repayment", ...EN_ACTIONS, ...EN_ACTIONS.flatMap((action) => [`${action} it`, `${action} that`, `${action} this`, `${action} them`])],
    thanks: ["thanks", "thank you", "thx", "cheers"],
    neither: ["don't stop", "dont stop", "do not stop", "don't cancel", "dont cancel", "do not cancel", "not cancel", "never cancel", "not yet", "no rush", "no idea", "not sure", "no fee"],
  },
  zh: {
    yes: ["是", "是的", "确认", "確認", "确定", "確定", "同意", "执行", "執行", "继续", "繼續", "开始吧", "开始", "就这样", "照做", "来吧", "要", "执行吧", "確認吧", "确认吧", "继续吧", "做吧"],
    soft: ["好", "好的", "好啊", "好吧", "可以", "可以的", "行", "行吧"],
    no: ["不", "不要", "不是", "不行", "不可以", "不用", "不用了", "取消", "算了", "停", "停止", "别", "別", "先不要", "先别", "不要了", "不了", "不想"],
    filler: ["了", "它", "这个", "這個", "这笔", "帮我", "幫我", "现在", "我", "操作", "交易", "执行它", "没问题", "沒問題", "没错", "对", "對"],
    please: ["请", "請", "啊", "哦", "呀"],
    pause: ["那", "那就", "就"],
    thanks: ["谢谢", "謝謝", "多谢"],
    neither: ["没问题吧", "沒問題吧", "对吧", "對吧", "是吧", "不要停", "别停", "不要停止", "别停止", "不要取消", "别取消", "不取消", "先不取消", "还没", "好不好", "行不行", "是不是", "对不对", "對不對", "要不要", "能不能", "可不可以", "可不可", "对了", "對了", "行了", "好了", "不确定", "不確定", "不知道", "不好说", "不急", "要是", "就是", "那是", "是哦", "好是好", "这个是", "我要", "我现在要"],
  },
  es: {
    yes: ["sí", "si", "claro que sí", "confirmar", "confirmo", "confirma", "confírmalo", "confirmado", "hazlo", "adelante", "dale", "procede", "ejecútalo", "envíalo", "por supuesto", "continúa", "continua", "continuar", "venga", "hazlo ya", "hazlo ahora", "sí quiero", "ejecuta"],
    soft: ["vale", "de acuerdo", "está bien", "claro", "ok"],
    no: ["no", "cancelar", "cancela", "cancélalo", "para", "detente", "olvídalo", "déjalo", "no lo hagas", "mejor no", "no quiero", "no lo quiero", "ya no quiero", "ya no lo quiero", "no sigas", "no gracias", "claro que no", "por supuesto que no", "ni hablar"],
    filler: ["lo", "la", "esto", "eso", "señor", "todo", "ahora mismo", "la operación", "la acción", "perfecto", "correcto", "sin problema"],
    please: ["por favor", "porfa"],
    pause: ["pues", "entonces", "ya", "ahora"],
    open: ["y", "que", "el", "pero"],
    names: ["ese", "este", "esa", "esta", "el swap", "el depósito", "el préstamo", "el loop", "el intercambio", "swap", "depósito", "préstamo", "loop"],
    thanks: ["gracias", "muchas gracias"],
    neither: ["si no", "no pares", "no canceles", "no cancelar", "no cancela", "no lo canceles", "no la canceles", "todavía no", "aún no", "no estoy seguro", "no estoy segura", "no sé"],
  },
  ar: {
    yes: ["نعم", "أجل", "اجل", "تأكيد", "أكد", "اكد", "أؤكد", "أكيد", "موافق", "أوافق", "نفذ", "نفّذ", "تفضل", "طبعا", "طبعاً", "بالتأكيد", "افعل ذلك", "افعلها", "استمر", "تابع", "يلا"],
    soft: ["حسنا", "حسناً", "حسنًا", "تمام", "ماشي"],
    no: ["لا", "إلغاء", "الغاء", "ألغ", "ألغها", "توقف", "كلا", "انس الأمر", "لا تفعل", "لا أريد", "لا اريد", "طبعا لا", "بالطبع لا"],
    filler: ["الآن", "الان", "ذلك", "هذا", "هذه", "العملية", "صحيح"],
    please: ["من فضلك", "لو سمحت"],
    pause: ["إذن", "يا"],
    open: ["و", "أن", "لكن"],
    thanks: ["شكرا", "شكراً", "شكرًا"],
    neither: ["لا تتوقف", "ليس بعد", "لا تلغ", "لا تلغي", "ليس الآن", "لست متأكدا", "لست متأكدًا", "لا بأس", "لا أعرف", "لا مشكلة"],
  },
  de: {
    yes: ["ja", "jawohl", "ja genau", "ja klar", "ja doch", "bestätigen", "bestätige", "bestätigt", "ich bestätige", "mach es", "mach's", "mach das", "mach mal", "los", "los geht's", "leg los", "gerne", "gern", "ausführen", "führ es aus", "führe es aus", "weiter", "natürlich", "jo", "fortfahren", "weitermachen", "mach weiter"],
    soft: ["in ordnung", "passt", "klar", "na klar", "sicher", "einverstanden", "ok"],
    no: ["nein", "nee", "abbrechen", "brich ab", "stopp", "stop", "lass es", "lass das", "vergiss es", "lieber nicht", "nicht", "nicht jetzt", "ich will nicht", "will ich nicht", "auf keinen fall", "sicher nicht", "natürlich nicht"],
    filler: ["es", "das", "sofort", "die aktion", "die transaktion", "einfach", "genau", "richtig", "perfekt", "kein problem"],
    please: ["bitte"],
    pause: ["dann", "mal", "jetzt", "also"],
    open: ["und", "ich", "die", "so", "doch", "aber"],
    names: ["den swap", "die einzahlung", "den kredit", "den loop", "swap", "einzahlung", "kredit", "loop", "mehr"],
    thanks: ["danke", "danke schön", "vielen dank"],
    neither: ["noch nicht", "nicht abbrechen", "nicht stoppen", "nicht sicher", "ich bin nicht sicher", "nicht richtig", "nicht stopp", "weiß nicht"],
  },
  hi: {
    yes: ["हाँ", "हां", "हा", "जी हाँ", "जी हां", "हाँ जी", "जी", "पुष्टि करें", "पुष्टि करो", "पुष्टि", "करो", "कर दो", "कर दीजिए", "करें", "आगे बढ़ो", "आगे बढ़ें", "बिल्कुल", "करो ना", "कर दो ना", "कर दीजिए ना", "करें ना", "हाँ ना", "जारी रखो", "जारी रखें"],
    soft: ["ठीक है", "ठीक"],
    no: ["नहीं", "नही", "ना", "रद्द करें", "रद्द करो", "रद्द कर दो", "रद्द", "रुको", "रुकें", "मत करो", "रहने दो", "मत", "नहीं चाहिए", "बिल्कुल नहीं"],
    filler: ["अभी", "इसे", "यह", "ये", "सही है", "सही", "कोई बात नहीं"],
    please: ["कृपया", "प्लीज"],
    pause: ["तो", "अब"],
    open: ["और", "लेकिन"],
    thanks: ["धन्यवाद", "शुक्रिया"],
    neither: ["मत रुको", "अभी नहीं", "पता नहीं", "ठीक है ना", "सही है ना", "रद्द मत करो", "रद्द मत करें"],
  },
  tr: {
    yes: ["evet", "onayla", "onaylıyorum", "onaylıyorum bunu", "yap", "yapalım", "devam et", "devam", "hadi", "tabii", "tabii ki", "elbette", "kabul", "kabul ediyorum", "gönder"],
    soft: ["tamam", "olur", "ok"],
    no: ["hayır", "hayir", "yok", "iptal", "iptal et", "vazgeç", "vazgeçtim", "dur", "durdur", "yapma", "olmaz", "boş ver", "gerek yok", "istemiyorum", "kesinlikle hayır", "şimdi değil", "devam etme"],
    filler: ["bunu", "onu", "hemen", "işlemi", "doğru", "sorun değil"],
    please: ["lütfen"],
    pause: ["o zaman", "şimdi"],
    open: ["ve", "ama"],
    thanks: ["teşekkürler", "teşekkür ederim", "sağ ol"],
    neither: ["durma", "iptal etme", "iptal etmeyin", "henüz değil", "emin değilim"],
  },
  nl: {
    yes: ["ja", "ja hoor", "jazeker", "bevestig", "bevestigen", "ik bevestig", "doe maar", "doe het", "doe dat", "ga door", "ga je gang", "ga maar", "natuurlijk", "voer uit", "voer het uit", "doe het maar", "bevestig het maar", "bevestig maar", "doe maar even", "doorgaan", "ga verder"],
    soft: ["oké", "oke", "is goed", "goed", "akkoord", "zeker", "ok"],
    no: ["nee", "annuleer", "annuleren", "stop", "laat maar", "niet doen", "niet", "toch niet", "vergeet het", "ik wil niet", "wil ik niet", "niet nu", "zeker niet", "liever niet", "natuurlijk niet"],
    filler: ["het", "dat", "dit", "meteen", "de actie", "de transactie", "klopt", "prima", "geen probleem"],
    please: ["alsjeblieft", "graag"],
    pause: ["dan", "nu"],
    open: ["en", "ik", "de", "maar", "even"],
    names: ["de swap", "de storting", "de lening", "de loop", "meer", "swap", "storting", "lening", "loop"],
    thanks: ["bedankt", "dank je", "dank je wel", "dankjewel"],
    neither: ["nog niet", "niet stoppen", "niet annuleren", "niet annuleer", "niet zeker", "ik weet het niet zeker", "niet goed", "ga"],
  },
  fr: {
    yes: ["oui", "ouais", "confirmer", "confirme", "confirmez", "je confirme", "vas-y", "vas y", "tu peux y aller", "vous pouvez y aller", "allez-y", "allez y", "allons-y", "bien sûr", "c'est parti", "fais-le", "fais le", "faites-le", "exécute", "envoie", "volontiers", "continue", "continuez", "continuer", "je veux bien", "oui je veux bien"],
    soft: ["d'accord", "daccord", "ça marche", "ça me va", "ok"],
    no: ["non", "annuler", "annule", "annulez", "arrête", "arrêtez", "stop", "laisse tomber", "ne fais pas ça", "pas maintenant", "oublie", "oublie ça", "je ne veux pas", "je ne veux plus", "je veux pas", "n'en veux pas", "surtout pas", "bien sûr que non"],
    filler: ["ça", "cela", "le", "la", "tout de suite", "l'action", "la transaction", "c'est bon", "parfait", "exact", "correct", "entendu", "pas de problème", "pas de souci"],
    please: ["s'il te plaît", "s'il vous plaît", "s'il te plait", "s'il vous plait", "stp", "svp"],
    pause: ["alors", "bon", "donc", "maintenant"],
    open: ["et", "que", "je", "mais"],
    names: ["le swap", "le dépôt", "l'emprunt", "le prêt", "la boucle", "swap", "dépôt", "emprunt", "de", "ce"],
    thanks: ["merci", "merci beaucoup"],
    neither: ["pas encore", "n'arrête pas", "n'annule pas", "n'annulez pas", "ne pas annuler", "ne t'arrête pas", "pas sûr", "pas sûre", "je ne suis pas sûr"],
  },
  id: {
    yes: ["ya", "iya", "konfirmasi", "saya konfirmasi", "lakukan", "setuju", "lanjut", "lanjutkan", "silakan", "tentu", "jalankan", "kirim"],
    soft: ["oke", "baik", "baiklah", "boleh", "ok"],
    no: ["tidak", "nggak", "enggak", "gak", "ga", "batal", "batalkan", "berhenti", "jangan", "jangan dulu", "tidak jadi", "nggak jadi", "gak jadi", "lupakan", "tidak usah", "tidak mau", "nggak mau", "gak mau"],
    filler: ["itu", "ini", "saja", "dong", "deh", "aja", "betul", "benar", "tidak masalah"],
    please: ["tolong"],
    pause: ["kalau begitu", "sekarang"],
    open: ["dan", "saya", "tapi"],
    thanks: ["terima kasih", "makasih"],
    neither: ["jangan berhenti", "jangan batalkan", "jangan dibatalkan", "belum", "tidak yakin", "tidak tahu"],
  },
  ja: {
    yes: ["はい", "うん", "ええ", "お願いします", "お願い", "お願いね", "確認", "確定", "実行", "実行して", "実行してください", "進めて", "進めてください", "続けて", "もちろん", "やって", "やってください"],
    soft: ["オーケー", "いいよ", "いいですよ"],
    no: ["いいえ", "いや", "キャンセル", "キャンセルで", "キャンセルして", "キャンセルしてください", "やめて", "やめてください", "やめる", "やめます", "やめておきます", "中止", "中止して", "だめ", "やっぱりやめる", "結構です", "ストップ", "止めて", "いらない", "いりません", "やらない", "実行しないで", "実行しないでください"],
    filler: ["いいですね", "それ", "これ", "今", "すぐ", "を", "大丈夫", "大丈夫です", "いいです", "その通り", "問題ない", "問題ありません", "問題ないです"],
    pause: ["で", "それで", "これで", "じゃあ", "では"],
    open: ["でも"],
    thanks: ["ありがとう", "ありがとうございます"],
    neither: ["やめないで", "やめないでください", "キャンセルしないで", "キャンセルしないでください", "まだ", "止めないで", "わからない", "わかりません"],
  },
  ko: {
    yes: ["네", "예", "응", "확인", "확인해", "확인해줘", "확인해주세요", "진행", "진행해", "진행해줘", "진행해주세요", "그대로 해주세요", "그대로 해줘", "해줘", "해주세요", "해", "하세요", "실행", "실행해", "실행해줘", "실행해주세요", "물론", "물론이죠", "계속", "계속해", "계속해줘", "승인"],
    soft: ["좋아", "좋아요", "좋습니다", "오케이", "그래"],
    no: ["아니", "아니요", "아니오", "아뇨", "취소", "취소해", "취소해줘", "취소해주세요", "그만", "그만해", "됐어", "됐어요", "하지 마", "하지마", "하지 마세요", "진행하지 마", "진행하지 마세요", "실행하지 마", "실행하지 마세요", "멈춰", "안 해", "안할래", "필요 없어", "싫어", "싫어요", "원하지 않아요", "안 할래요"],
    filler: ["이거", "지금", "바로", "괜찮아", "괜찮아요", "괜찮습니다", "맞아", "맞아요", "문제없어", "문제 없어요"],
    please: ["좀", "제발", "부탁해", "부탁해요", "부탁합니다"],
    pause: ["그럼", "그거"],
    open: ["근데", "그런데", "하지만"],
    thanks: ["고마워", "고마워요", "감사합니다"],
    neither: ["멈추지 마", "취소하지 마", "취소하지 마세요", "아직", "모르겠어", "모르겠어요"],
  },
  pt: {
    yes: ["sim", "claro que sim", "confirmar", "confirmo", "confirma", "confirme", "pode", "pode sim", "pode ser", "pode fazer", "faça", "faz", "faz isso", "faça isso", "vai", "vai em frente", "vá em frente", "com certeza", "prossiga", "envia", "execute", "manda ver", "continue", "continua", "continuar", "pode confirmar", "pode ir", "sim quero"],
    soft: ["está bem", "tá bom", "de acordo", "claro", "ok"],
    no: ["não", "nao", "cancelar", "cancela", "cancele", "para", "pare", "deixa", "deixa pra lá", "esquece", "não faça isso", "melhor não", "não quero", "não quero mais", "já não quero", "claro que não", "agora não", "nem pensar"],
    filler: ["isso", "isto", "agora mesmo", "a ação", "a transação", "tudo", "perfeito", "certo", "beleza", "isso mesmo", "sem problema"],
    please: ["por favor"],
    pause: ["então", "já", "agora"],
    open: ["e", "que", "a", "o", "mas"],
    names: ["esse", "essa", "este", "esta", "o swap", "o depósito", "o empréstimo", "o loop", "a troca", "swap", "depósito", "empréstimo", "loop"],
    thanks: ["obrigado", "obrigada", "valeu"],
    neither: ["ainda não", "não pare", "não cancele", "não cancela", "não cancelar", "nao cancela", "nao cancele", "não tenho certeza", "não sei"],
  },
  ru: {
    yes: ["да", "ага", "угу", "подтверждаю", "подтвердить", "подтверди", "давай", "давайте", "делай", "сделай", "сделай это", "выполняй", "выполни", "вперёд", "вперед", "конечно", "согласен", "согласна", "продолжай", "отправляй", "поехали"],
    soft: ["хорошо", "ладно", "окей", "ок"],
    no: ["нет", "отмена", "отмени", "отменить", "отмените", "стоп", "не надо", "не нужно", "остановись", "не делай", "не делай этого", "передумал", "передумала", "забудь", "хватит", "не хочу", "конечно нет", "ни в коем случае"],
    filler: ["отлично", "это", "прямо сейчас", "операцию", "действие", "верно", "правильно", "без проблем"],
    please: ["пожалуйста"],
    pause: ["тогда", "ну", "сейчас"],
    open: ["и", "я", "но", "или"],
    names: ["обмен", "депозит", "заём", "этот", "больше"],
    thanks: ["спасибо"],
    neither: ["ещё нет", "еще нет", "не отменяй", "не отменяйте", "не надо отменять", "не останавливайся", "пока нет", "да ладно", "да нет", "не уверен", "не уверена", "не сейчас", "не знаю"],
  },
}

/**
 * "Forget it, I won't borrow", "算了，不借了", "ya no quiero depositar": a no that names what they will not do. Each
 * `not` with each `act` is a no; with a word that itself drops something ("I won't cancel") it answers nothing.
 */
const REFUSALS: Record<string, { not: string[]; act: string[]; drop: string[]; whole?: string[] }> = {
  en: {
    not: ["i won't", "i wont", "won't", "wont", "i will not", "will not", "i'm not going to", "i am not going to", "not going to", "i'm not gonna", "not gonna", "i don't want to", "i dont want to", "i do not want to", "don't want to", "dont want to", "i no longer want to", "no longer want to", "i don't wanna", "i'd rather not", "i'd prefer not to", "i don't", "i do not", "don't", "do not"],
    act: [...EN_ACTIONS, "do it", "do that", "do this", "go ahead", "proceed", "confirm", "sell", "buy", "convert"],
    drop: ["cancel", "stop", "forget", "drop", "skip", "abort", "leave", "cancel it", "stop it", "forget it", "drop it", "skip it", "leave it"],
    whole: ["i'm not borrowing", "i'm not depositing", "i'm not swapping", "i'm not staking", "i'm not withdrawing", "i'm not repaying", "i'm not doing it", "not borrowing", "not depositing", "not swapping", "not staking", "not withdrawing", "not repaying", "not doing it", "i won't", "i wont", "i will not", "i'm not going to"],
  },
  zh: {
    not: ["不", "不想", "不想再", "不要", "我不", "我不想", "不打算", "先不", "暂时不", "不再", "不会"],
    act: ["借", "借款", "借钱", "借錢", "存", "存款", "存钱", "存入", "还", "還", "还款", "还钱", "取", "取款", "取出", "提取", "提现", "换", "換", "兑换", "兌換", "交换", "质押", "質押", "抵押", "解押", "循环", "循環", "做", "弄", "搞", "买", "買", "卖", "賣", "操作"],
    drop: ["取消", "停", "停止", "算了", "放弃"],
  },
  es: {
    not: ["no voy a", "ya no voy a", "no quiero", "ya no quiero", "no deseo", "prefiero no", "mejor no"],
    act: ["pedir prestado", "pedirlo prestado", "pedir el préstamo", "tomar prestado", "tomar el préstamo", "depositar", "depositarlo", "retirar", "retirarlo", "pagar", "pagarlo", "devolver", "devolverlo", "cambiar", "cambiarlo", "intercambiar", "vender", "comprar", "hacerlo", "hacer nada", "hacer eso", "confirmar", "seguir", "continuar"],
    drop: ["cancelar", "cancelarlo", "parar", "dejarlo"],
    whole: ["no pido prestado", "ya no pido prestado", "no deposito", "ya no deposito", "no retiro", "ya no retiro", "no lo hago", "ya no lo hago"],
  },
  ar: {
    not: ["لن", "لا أريد أن", "لا اريد ان", "لم أعد أريد أن"],
    act: ["أقترض", "اقترض", "أودع", "اودع", "أسحب", "اسحب", "أسدد", "اسدد", "أبدل", "ابدل", "أفعل", "أفعل ذلك", "أفعلها"],
    drop: ["ألغي", "الغي", "أتوقف"],
    whole: ["لا أريد الاقتراض", "لا اريد الاقتراض", "لا أريد الإيداع", "لا أريد السحب", "لا أريد السداد", "لا أريد التبديل"],
  },
  de: {
    not: ["ich will nicht", "ich möchte nicht", "will nicht", "möchte nicht", "ich will nicht mehr", "ich möchte nicht mehr", "will nicht mehr", "ich werde nicht"],
    act: ["leihen", "ausleihen", "einzahlen", "abheben", "auszahlen", "zurückzahlen", "tauschen", "staken", "verkaufen", "kaufen", "machen", "bestätigen", "weitermachen"],
    drop: ["abbrechen", "stoppen", "aufhören"],
    whole: ["ich leihe nicht", "ich leihe nichts", "ich leihe doch nicht", "ich zahle nicht ein", "ich zahle nichts ein", "ich tausche nicht", "ich mache es nicht", "ich mach es nicht", "ich mache das nicht"],
  },
  hi: {
    not: [],
    act: [],
    drop: [],
    whole: ["उधार नहीं लूंगा", "उधार नहीं लूँगा", "उधार नहीं लूंगी", "उधार नहीं लूँगी", "उधार नहीं लेना", "उधार नहीं लेना है", "उधार नहीं चाहिए", "जमा नहीं करूंगा", "जमा नहीं करूँगा", "जमा नहीं करूंगी", "जमा नहीं करना", "जमा नहीं करना है", "नहीं करना", "नहीं करना है", "नहीं करूंगा", "नहीं करूँगा", "नहीं करूंगी", "निकालना नहीं है", "नहीं निकालना", "मुझे नहीं करना", "मुझे उधार नहीं लेना", "मुझे उधार नहीं चाहिए", "मैं उधार नहीं लूंगा", "मैं उधार नहीं लूंगी"],
  },
  tr: {
    not: [],
    act: [],
    drop: [],
    whole: ["borç almayacağım", "ödünç almayacağım", "almayacağım", "yatırmayacağım", "çekmeyeceğim", "ödemeyeceğim", "değiştirmeyeceğim", "takas etmeyeceğim", "stake etmeyeceğim", "yapmayacağım", "borç almak istemiyorum", "ödünç almak istemiyorum", "yatırmak istemiyorum", "çekmek istemiyorum", "ödemek istemiyorum", "değiştirmek istemiyorum", "takas etmek istemiyorum", "yapmak istemiyorum", "artık istemiyorum"],
  },
  nl: {
    not: ["ik wil niet", "ik wil niet meer", "wil niet", "wil niet meer", "ik ga niet", "ik ga toch niet"],
    act: ["lenen", "storten", "opnemen", "terugbetalen", "aflossen", "ruilen", "wisselen", "staken", "verkopen", "kopen", "doen", "doorgaan", "bevestigen"],
    drop: ["annuleren", "stoppen"],
    whole: ["ik leen niet", "ik leen niets", "ik leen toch niet", "ik stort niet", "ik stort niets", "ik doe het niet", "ik doe het toch niet"],
  },
  fr: {
    not: ["je ne veux pas", "je ne veux plus", "je veux pas", "je veux plus", "je ne vais pas", "je ne vais plus", "je vais pas"],
    act: ["emprunter", "déposer", "deposer", "retirer", "rembourser", "échanger", "convertir", "staker", "vendre", "acheter", "le faire", "faire ça", "confirmer", "continuer"],
    drop: ["annuler", "arrêter"],
    whole: ["je n'emprunte pas", "je n'emprunte plus", "j'emprunte pas", "j'emprunte plus", "je ne dépose pas", "je ne dépose plus", "je ne retire pas", "je ne retire plus", "je ne le fais pas", "je ne le fais plus"],
  },
  id: {
    not: ["tidak mau", "nggak mau", "gak mau", "saya tidak mau", "tidak jadi", "nggak jadi", "gak jadi", "saya tidak jadi", "tidak akan", "saya tidak akan"],
    act: ["pinjam", "meminjam", "setor", "menyetor", "deposit", "tarik", "menarik", "bayar", "membayar", "tukar", "menukar", "swap", "staking", "melakukannya"],
    drop: ["batal", "batalkan", "membatalkan", "berhenti"],
  },
  ja: {
    not: [],
    act: [],
    drop: [],
    whole: ["借りない", "借りません", "借りないで", "借りないことにする", "借りないことにします", "借りたくない", "借りたくないです", "借りるのをやめる", "借りるのはやめる", "借りるのはやめます", "預けない", "預けません", "預けたくない", "預けるのはやめる", "引き出さない", "引き出しません", "返済しない", "返済しません", "交換しない", "交換しません", "スワップしない", "スワップしません", "ステークしない", "ステークしません", "しない", "しません", "やりません", "やりたくない"],
  },
  ko: {
    not: ["안"],
    act: ["빌릴래", "빌릴래요", "빌려", "빌려요", "빌릴게", "빌릴게요", "예치할래", "예치할래요", "예치할게", "예치할게요", "입금할래", "출금할래", "갚을래", "교환할래", "스왑할래", "스테이킹할래", "할게", "할게요", "할래", "할래요"],
    drop: ["취소할래", "취소할게", "멈출래"],
    whole: ["빌리지 않을래", "빌리지 않을래요", "빌리지 않을게요", "빌리지 않겠습니다", "빌리고 싶지 않아", "빌리고 싶지 않아요", "예치하지 않을래", "예치하지 않을래요", "예치하지 않겠습니다", "하지 않을래", "하지 않을래요", "하지 않겠습니다", "하고 싶지 않아", "하고 싶지 않아요"],
  },
  pt: {
    not: ["não vou", "nao vou", "não vou mais", "já não vou", "não quero", "nao quero", "não quero mais", "já não quero", "prefiro não"],
    act: ["pegar emprestado", "pedir emprestado", "tomar emprestado", "emprestar", "depositar", "sacar", "retirar", "pagar", "trocar", "vender", "comprar", "fazer isso", "fazer", "confirmar", "continuar"],
    drop: ["cancelar", "parar"],
    whole: ["não deposito", "não deposito mais", "não pego emprestado", "não faço isso", "não faço mais"],
  },
  ru: {
    not: ["не буду", "я не буду", "не хочу", "я не хочу", "больше не хочу", "уже не хочу", "не стану"],
    act: ["занимать", "брать", "брать в долг", "брать кредит", "брать заём", "брать займ", "вносить", "депонировать", "класть", "выводить", "снимать", "погашать", "возвращать", "менять", "обменивать", "продавать", "покупать", "стейкать", "делать это", "делать", "этого делать", "подтверждать"],
    drop: ["отменять", "отменить", "останавливаться"],
  },
}
for (const [base, { not, act, drop, whole = [] }] of Object.entries(REFUSALS)) {
  const phrases = PHRASES[base]!
  const gap = base === "zh" ? "" : " "
  const each = (words: string[]) => not.flatMap((no) => words.map((word) => `${no}${gap}${word}`))
  const refusals = [...each(act), ...whole]
  // "不借了吧", "不借啦": Chinese closes such a no with a small word that alone would make a yes sound unsure.
  phrases.no.push(...refusals, ...(base === "zh" ? refusals.flatMap((words) => ["吧", "啦", "了吧", "了啦"].map((end) => `${words}${end}`)) : []))
  phrases.neither = [...(phrases.neither ?? []), ...each(drop)]
}
PHRASES.zh!.no.push("算了吧")
// "I won't cancel", where the refusal comes last.
PHRASES.ja!.neither!.push("キャンセルしない", "キャンセルしません", "やめない", "やめません", "止めない", "中止しない", "中止しません")
PHRASES.ko!.neither!.push("취소 안 할래", "취소 안 할래요", "취소 안 할게", "취소 안 할게요", "취소하지 않을래", "취소하지 않을래요", "취소하지 않을게요", "취소하지 않겠습니다")
PHRASES.hi!.neither!.push("रद्द नहीं करना", "रद्द नहीं करना है", "रद्द नहीं करूंगा", "रद्द नहीं करूँगा", "रद्द नहीं करूंगी")

type Kind = keyof Phrases
type Entry = { text: string; kind: Kind }

/** One spelling for the same words: lower case, one apostrophe, no punctuation, single spaces. */
function clean(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    // The Turkish "İptal" lowers to an i with a dot of its own.
    .replace(/i\u0307/g, "i")
    .replace(/[\u2018\u2019\u02bc`´]/g, "'")
    // A smile beside the answer changes nothing.
    .replace(/[\uFE0F\u{1F3FB}-\u{1F3FF}\u{1F600}-\u{1F606}\u{1F609}\u{1F60A}\u{1F642}\u{1F64F}\u{1F680}\u{1F4AA}]/gu, "")
    .replace(/[.!,;:¡¿。！，、；：…،؛।"“”„«»()\u2013\u2014]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Scripts written without spaces (or, Korean, with endings joined on): a phrase may end anywhere in them. */
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const WORD_CHAR = /[\p{L}\p{M}\p{N}']/u

const cached = new Map<string, Entry[]>()
/**
 * A language's phrases, longest first ("не надо" before "не"), with English's beside them for the app's own language
 * ("ok, mach es"); the language's own meaning wins.
 */
function entriesFor(base: string, withEnglish: boolean): Entry[] {
  const key = `${base}${withEnglish ? "+en" : ""}`
  const known = cached.get(key)
  if (known) return known
  const byText = new Map<string, Kind>()
  for (const lists of base === "en" || !withEnglish ? [PHRASES[base]] : [PHRASES[base], PHRASES.en]) {
    if (!lists) continue
    for (const kind of ["neither", "yes", "soft", "no", "thanks", "please", "filler", "pause", "open", "interj", "names"] as const)
      for (const phrase of lists[kind] ?? []) {
        const text = clean(phrase)
        if (text && !byText.has(text)) byText.set(text, kind)
      }
  }
  const entries = [...byText].map(([text, kind]) => ({ text, kind })).sort((a, b) => b.text.length - a.text.length)
  cached.set(key, entries)
  return entries
}

/** A reply's words as a run of known phrases, or null when any part of it is not one. */
function phrasesOf(said: string, base: string, withEnglish: boolean): Entry[] | null {
  const phrases: Entry[] = []
  let rest = said
  while (rest) {
    const hit = entriesFor(base, withEnglish).find(({ text }) => {
      if (!rest.startsWith(text)) return false
      const next = rest[text.length]
      return next === undefined || !WORD_CHAR.test(next) || (JOINED.test(text[text.length - 1]!) && JOINED.test(next))
    })
    if (!hit) return null
    phrases.push(hit)
    rest = rest.slice(hit.text.length).trimStart()
  }
  return phrases
}

/** The longest answer: past it a run of yes words is someone talking, not answering. */
const MAX_PHRASES = 14

type Reading = "confirm" | "cancel" | "neither" | null

/** What a reply says in one language: a yes, a no, words of it that are neither, or null when it is not all its words. */
function readingOf(text: string, base: string, withEnglish: boolean): Reading {
  if (/[?？؟\p{N}$€£¥%]/u.test(text)) return null
  // "No, cancela" is a no; "no cancela", with no comma, says not to cancel.
  const first = /^\s*(no|não|nao)\s*[,.;!]\s*(?=\p{L})/iu.exec(text)
  const known = first && phrasesOf(clean(first[1]!), base, withEnglish)
  const rest = phrasesOf(clean(known ? text.slice(first[0].length) : text), base, withEnglish)
  if (!rest?.length) return null
  const phrases = [...(known ?? []), ...rest]
  const kinds = phrases.map(({ kind }) => kind)
  const has = (kind: Kind) => kinds.includes(kind)
  const last = kinds[kinds.length - 1]
  // Cut short ("yes and", "ok, um"), or a phrase that says neither.
  if (kinds.length > MAX_PHRASES || has("neither") || last === "open" || last === "interj") return "neither"
  // A "no" anywhere wins over a "yes" ("no, don't confirm"), and may explain itself ("no, I don't want that swap
  // anymore"); with both and more words it is a sentence about something ("yes, and I don't").
  if (has("no")) return has("open") && has("yes") ? "neither" : "cancel"
  // A yes is only a yes: "you sure", "would you approve", "just to confirm" each ran a card (24 Dec recheck).
  if (has("open")) return "neither"
  const yes = phrases.filter(({ kind }) => kind === "yes")
  if (yes.length) {
    // "Yes, deposit it" names what the card does; "yes, the swap" may be about to ask for another.
    if (phrases.some(({ kind, text: words }) => kind === "names" && !/\s(?:it|that|this|them)$/.test(words))) return "neither"
    // "yes, now" may go on; "do it now" and "yes, do it then" are whole.
    const whole = yes.length > 1 || /\s/.test(yes[0]!.text)
    return last === "pause" && !whole ? "neither" : "confirm"
  }
  // "Ok", "ok please", "ok, swap it": the agreement is the whole reply. "Ok thanks", "oh ok" and "ok, now" are not a yes.
  const spoken = phrases.filter(({ kind, text: words }) => kind !== "please" && !(kind === "names" && /\s(?:it|that|this|them)$/.test(words)))
  return spoken.length > 0 && spoken.every(({ kind }) => kind === "soft") ? "confirm" : "neither"
}

const answerOf = (reading: Reading) => (reading === "confirm" || reading === "cancel" ? reading : null)

/**
 * "confirm", "cancel" or null for a typed or spoken reply, in the app's language or English. Null is a message for the
 * model: a question, a change ("yes but make it 5"), a request beside the yes, or a sentence cut short.
 */
export function yesNoAnswer(text: string, htmlLang?: string | null): "confirm" | "cancel" | null {
  return answerOf(readingOf(text, (htmlLang ?? "en").toLowerCase().split("-")[0]!, true))
}

/**
 * A yes or no in any of the app's languages, the app's own (`htmlLang`) read first. A chat is not always in the app's
 * language: "sí, hazlo" to a card explained in Spanish, with the app in English, ran nothing (24 Dec live check).
 * Words the app's language or English knows are read there alone, and languages that disagree give no answer: "ok so"
 * confirmed because "so" is a small word in German, and the Spanish "ya" because it is the Indonesian yes.
 */
export function yesNoAnyLanguage(text: string, htmlLang?: string | null): "confirm" | "cancel" | null {
  const own = (htmlLang ?? "en").toLowerCase().split("-")[0]!
  for (const base of new Set([own, "en"])) {
    const reading = readingOf(text, base, true)
    if (reading) return answerOf(reading)
  }
  // Another language, with an English "ok" allowed only at its start ("ok mach es").
  const rest = text.replace(/^\s*(?:ok|okay)\b[\s,.!]*/i, "") || text
  const readings = Object.keys(PHRASES).filter((base) => base !== own && base !== "en").map((base) => readingOf(rest, base, false)).filter((reading) => reading !== null)
  return readings.length > 0 && readings.every((reading) => reading === readings[0]) ? answerOf(readings[0]!) : null
}
