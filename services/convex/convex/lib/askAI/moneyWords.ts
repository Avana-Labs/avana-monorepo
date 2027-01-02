// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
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

export const RATE_WORDS = new RegExp(
  "(?<![\\p{L}])(?:taux|tasas?|taxas?|zins\\p{L}*|rendite|rendement\\p{L}*|rendimiento\\p{L}*|rendimento\\p{L}*|rente|faiz\\p{L}*|bunga|suku bunga|marchés|mercados|m[äa]rkte|mercati|piyasalar\\p{L}*|рынк\\p{L}*|ставк\\p{L}*|доходност\\p{L}*|معدل|فائدة|ब्याज|दर)(?![\\p{L}])|利率|利息|收益率|金利|利回り|금리|이자|수익률",
  "iu",
)

/** "Prima de riesgo", "prime de risque": what a borrower pays on top of the rate for the collateral pledged. */
export const PREMIUM_WORDS =
  /(?<!\p{L})(?:primas?(?: de riesgo)?|primes? de risque|pr[êée]mios? de risco|risikoprämie\p{L}*|risikoaufschl\p{L}*|risicopremie\p{L}*|risk primi\p{L}*|premi risiko|преми\p{L}* за риск|علاوة (?:ال)?مخاطر|जोखिम प्रीमियम)(?!\p{L})|风险溢价|風險溢價|リスク・?プレミアム|(?:위험|리스크) ?프리미엄/iu

/** A question about the premium, in any language, with no word for depositing: what a borrower pays. */
export const asksBorrowPremium = (text: string) =>
  PREMIUM_WORDS.test(text) || (/\bpremiums?\b/i.test(text) && !/\b(?:earn\w*|supply|supplying|deposit\w*|lend\w*)\b/i.test(text) && !DEPOSIT_WORDS.test(text))

const SAFEST_WORDS =
  /\b(?:safest|least risky|less risky|most secure|(?:lowest|least|smallest)[- ]+risk)\b|(?<!\p{L})(?:m[áa]s segur\p{L}*|menos (?:riesgo\p{L}*|arriesgad\p{L}*|arriscad\p{L}*|risco)|(?:menor|m[áa]s bajo) (?:riesgo|risco)|mais segur\p{L}*|(?:plus|moins) (?:s[ûu]r\p{L}*|risqu\p{L}*)|sicherst\p{L}*|(?:geringst|niedrigst|kleinst)\p{L}* risiko|veiligst\p{L}*|laagste risico|paling aman|risiko (?:terendah|terkecil)|en güvenli|en düşük risk\p{L}*|сам\p{L}* (?:безопасн|надёжн|надежн)\p{L}*|наименее рискован\p{L}*|الأكثر أمان\p{L}*|الأقل مخاطر\p{L}*|सबसे (?:सुरक्षित|कम जोखिम))|最安全|最低风险|风险最低|風險最低|最も安全|一番安全|リスクが(?:最も|一番)低|가장 안전|위험이 가장 (?:낮|적)/iu
const LP_WORDS =
  /(?<![a-z])(?:lps?|pools?|liquidity|collaterals?|pledg\w*)(?![a-z])|\bborrow against\b|(?<!\p{L})(?:garant[ií]as?|colateral\p{L}*|collat[ée]ra\p{L}*|sicherheit\p{L}*|onderpand|teminat\p{L}*|jaminan|agunan|залог\p{L}*)(?!\p{L})|抵押|担保|담보/iu

/** "The lowest-risk LP to borrow against": the LP markets by Max LTV, the highest first. Never a question about the LPs the asker holds, or about Earn, Loop or Umbrella. */
export const asksSafestLp = (text: string) =>
  SAFEST_WORDS.test(text) &&
  LP_WORDS.test(text) &&
  !OWN_WORDS.test(text) &&
  !/\b(?:my|our|mine|(?:i|we) (?:have|hold|own)|earn\w*|deposit\w*|lend\w*|loop\w*|umbrella|stak\w*)\b/i.test(text)

/** A question for a rate, a deposit, a borrow or the markets, in the app's languages: a price word beside one never cuts the answer down to the price ("compare the GHO and USDC borrow APY, and the WETH price"). */
export const asksMarketFigures = (text: string) =>
  /\b(?:apy|apr|rates?|yields?|borrow\w*|deposit\w*|earn\w*|supply\w*|lend\w*|loans?|debts?|markets?|leverage\w*|loops?)\b/i.test(text) ||
  BORROW_WORDS.test(text) ||
  DEPOSIT_WORDS.test(text) ||
  RATE_WORDS.test(text)

export const asksCostOrPay = (text: string) =>
  !OWN_WORDS.test(text) && ((BORROW_WORDS.test(text) && COST_WORDS.test(text)) || (DEPOSIT_WORDS.test(text) && PAYS_WORDS.test(text)))
