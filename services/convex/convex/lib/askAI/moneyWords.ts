// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * The words for borrowing and depositing in the app's other languages. English has its own patterns; read in English
 * alone, a French borrow question got the Loop table and a Spanish one no rate at all (24 Dec).
 */
export const BORROW_WORDS =
  /(?<!\p{L})(?:prestad\p{L}*|préstamos?|prestamos?|endeud\p{L}*|deudas?|emprunt\p{L}*|dettes?|leih\p{L}*|ausleih\p{L}*|kredit\p{L}*|darlehen\p{L}*|schuld\p{L}*|lenen|leen\p{L}*|lening\p{L}*|emprést\p{L}*|emprest\p{L}*|dívidas?|borç\p{L}*|kredi\p{L}*|pinjam\p{L}*|utang|заём|займ\p{L}*|заним\p{L}*|занять|одолж\p{L}*|кредит\p{L}*|долг\p{L}*|اقتراض|الاقتراض|قرض|أقترض|उधार|ऋण|कर्ज)(?!\p{L})|借(?!出)|贷|貸|ローン|대출|빌리|빌려|차입/iu
export const DEPOSIT_WORDS =
  /(?<!\p{L})(?:dep[oó]sit\p{L}*|dépôts?|dépos\p{L}*|einzahl\p{L}*|einlage\p{L}*|spar\p{L}*|storting\p{L}*|storten|mevduat\p{L}*|yatır\p{L}*|simpanan|setor\p{L}*|deposito|вклад\p{L}*|депозит\p{L}*|الإيداع|إيداع|ودائع|जमा)(?!\p{L})|存款|存入|存|預け|預金|入金|예치|예금|입금/iu

const COST_WORDS =
  /(?<!\p{L})(?:cuest\p{L}*|cost[aoe]\p{L}*|coût\p{L}*|cout\p{L}*|koste\p{L}*|kost|cust\p{L}*|maliyet\p{L}*|biaya\p{L}*|ongkos|стоит|стоимост\p{L}*|стоить|обойд\p{L}*|تكلفة|يكلف|يكلفني|लागत|ख़र्च|खर्च|लगेगा|लगता)(?!\p{L})|成本|费用|費用|花多少|要花|コスト|いくらかか|비용|얼마나 드|얼마 드/iu
const PAYS_WORDS =
  /(?<!\p{L})(?:rapport\p{L}*|gagn\p{L}*|gano|ganar\p{L}*|gana|rinde\p{L}*|bringt|bringen|verdien\p{L}*|opleve\p{L}*|levert|rend\p{L}*|ganho|kazan\p{L}*|getir\p{L}*|menghasilkan|hasil\p{L}*|принос\p{L}*|зараб\p{L}*|أكسب|يكسب|عائد|कमा\p{L}*|मिलेगा)(?!\p{L})|赚|賺|稼|もらえ|벌|받을 수/iu
/** "My deposits", "my loan": what the wallet holds, never a market's rate. */
export const OWN_WORDS =
  /(?<!\p{L})(?:mes|mon|ma|mis|mi|mein\p{L}*|mijn|onze|meus?|minhas?|мо[ийяеюё]\p{L}*|saya|मेरे|मेरी|मेरा)(?!\p{L})|我的|私の|내 /iu

/** A rate or markets word in the app's other languages ("taux", "tasa", "Zinssatz", "利率", "marchés"). */
export const RATE_WORDS = new RegExp(
  "(?<![\\p{L}])(?:taux|tasas?|taxas?|zins\\p{L}*|rendite|rendement\\p{L}*|rendimiento\\p{L}*|rendimento\\p{L}*|rente|faiz\\p{L}*|bunga|suku bunga|marchés|mercados|m[äa]rkte|mercati|piyasalar\\p{L}*|рынк\\p{L}*|ставк\\p{L}*|доходност\\p{L}*|معدل|فائدة|ब्याज|दर)(?![\\p{L}])|利率|利息|收益率|金利|利回り|금리|이자|수익률",
  "iu",
)

/**
 * "¿Cuánto cuesta pedir prestado GHO?", "Combien rapporte un dépôt USDC ?": what borrowing costs or a deposit pays,
 * with no rate word. It read no market and answered that it had no rate.
 */
export const asksCostOrPay = (text: string) =>
  !OWN_WORDS.test(text) && ((BORROW_WORDS.test(text) && COST_WORDS.test(text)) || (DEPOSIT_WORDS.test(text) && PAYS_WORDS.test(text)))
