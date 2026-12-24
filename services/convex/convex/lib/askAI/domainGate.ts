// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { routeAaveTool, AAVE_MODEL_TOOLS, type AaveModelTool } from "./aaveRouting"
import { HELD_ACTION_KINDS, actionAskFromPrompt, normalizeAskAIPrompt } from "./actionIntent"
import { ASK_AI_CONFIG } from "./config"
import { BORROW_WORDS, OWN_WORDS, RATE_WORDS, asksCostOrPay } from "./moneyWords"
import { splitQuotedPrompt } from "./quotes"
import { isPriceChartRequest } from "./priceChart"
import { shocksFromPrompt } from "./sandboxSnapshot"
import { namesAaveProtocol } from "./symbols"
export const ASK_AI_DOMAIN_CATEGORIES = [
  "avana",
  "lp_collateral",
  "defi_lending",
  "crypto_market",
  "dex_pool",
  "aave",
  "position_risk",
  "protocol_education",
  "unsupported",
] as const

export const ASK_AI_INTENTS = [
  "position",
  "market",
  "pool",
  "borrow_simulation",
  "stress_test",
  "comparison",
  "education",
  "risk",
  "chart",
  "news",
  "unsupported",
] as const

type AskAIDomainCategory = (typeof ASK_AI_DOMAIN_CATEGORIES)[number]
type AskAIIntent = (typeof ASK_AI_INTENTS)[number]

type DomainResult = {
  allowed: boolean
  category: AskAIDomainCategory
  intent: AskAIIntent
  confidence: number
}

/**
 * The vocabulary people actually use for "the money and positions I hold here",
 * including the words the product itself puts on screen (the read_portfolio
 * tool, the dashboard's "Net Value" headline). Kept as one source
 * string so the position patterns and the `classifyAskAIDomain` safety net can
 * never drift apart.
 */
const HOLDINGS_WORDS =
  "portfolio|dashboard|net ?(?:value|worth)|total ?(?:value|balance)|balances?|holdings?|positions?|funds?|assets?|collateral|debts?|loans?|borrows?|borrowings?|borrowed|deposits?|deposited|supplied|supplying|lent|lending|staked?|staking|cooldown|withdrawals?|withdraw|unstake|equity|exposure|allocation|pn ?l|p&l|profits?|(?<!impermanent )loss(?:es)?|gains?|returns?|earnings?|earning|earned|interest|yields?|leveraged?|loops?|looping|ltv|health ?factor|liquidat\\w*|buffer|margin|headroom|capacity|credit|invested|investments?|capital|account|wallets?|money|cash|rewards?" +
  // Web3-native ways of naming the same thing.
  "|bags?|stack|book|notional|size|position size|collateral ?ratio|borrow ?power|supply ?balance|debt ?balance|a ?tokens?|receipt ?tokens?|lp ?tokens?|shares?|principal|apy ?earned|interest ?earned|accrued|claimable|unclaimed|vested|locked|unlocked|idle|deployed|dry ?powder|roi|apy i(?:'m)? ?(?:getting|earning)|points?|airdrops?|emissions|incentives"

const HOLDINGS_TOPIC_PATTERN = new RegExp(`\\b(?:${HOLDINGS_WORDS})\\b`, "i")

/** First-person subject, including the common contractions. */
const PERSONAL_SUBJECT_PATTERN =
  /\b(?:my|mine|our|ours|me|us|i|we)\b|\bi['’]?(?:m|ve|ll|d)\b|\bwe['’]?(?:re|ve|ll|d)\b/i

/**
 * Nouns that in this app can only mean the signed-in user's own view. Used only
 * by the late safety net, so an educational "how does portfolio valuation work"
 * still classifies as education first.
 */
const SELF_NOUN_PATTERN = /\b(?:portfolio|dashboard|net ?(?:value|worth))\b/i

/** Danger framing, including phrasings that never say "liquidated". */
const RISK_TOPIC_PATTERN =
  /\b(?:risk|risky|riskier|safe|safety|unsafe|danger(?:ous)?|liquidat\w*|health ?factor|underwater|margin ?call|wreck(?:ed)?|rekt|blow ?up|survive|make it|hold up|buffer|headroom|ltv|exposed|drawdown)\b/i

const POSITION_PATTERNS = [
  new RegExp(`\\b(?:my|our)\\b.{0,40}\\b(?:${HOLDINGS_WORDS})\\b`, "i"),
  // Reverse order too: "the debt on my loop", "balance in my account".
  new RegExp(`\\b(?:${HOLDINGS_WORDS})\\b.{0,30}\\b(?:my|our)\\b`, "i"),
  /\bwhat(?:'s| is) in (?:my|our) (?:wallet|portfolio|account)\b/i,
  /\b(show|analy[sz]e|compare|review|check|open)\b.{0,20}\b(my|our)\b/i,
  /\bhow much can i borrow\b/i,
  /\b(can i borrow|borrow another|borrow more|borrowing capacity|borrow power|close am i to liquidation)\b/i,
  /\b(?:take out|draw|draw down|top up|increase|add to|extend)\b.{0,24}\b(?:more|another|my)?\s*(?:loan|debt|borrow\w*|leverage|position|credit)\b/i,
  /\bhow much more can (?:i|we) (?:borrow|draw|take|get)\b/i,
  // First-person holdings without a literal "my" ("do I have a USDC balance?",
  // "how much ETH do I have", "I hold any GHO"). Kept in first-person + a
  // possession verb so it does not swallow general market questions.
  /\b(?:do|did|have|has)\s+(?:i|we)\s+(?:have|own|hold|got|owe|owed)\b/i,
  /\b(?:how much|what|any).{0,40}\bdo (?:i|we) (?:have|own|hold|owe)\b/i,
  /\b(?:i|we) (?:have|own|hold|holding|got|owe|deposited|borrowed|staked|supplied|lent|looped)\b/i,
  /\b(?:cooldown|withdrawal window|ready to (?:withdraw|unstake)|can (?:i|we) (?:withdraw|unstake))\b/i,
  // Performance framing: "how's my ...", "am I up?", "did I make money?".
  /\bhow(?:'s| is| are)?\s+(?:my|our)\b/i,
  /\bhow (?:am|are) (?:i|we) doing\b/i,
  /\b(?:am|are) (?:i|we) (?:up|down|profitable|in profit|in the green|in the red|losing|winning|even|break ?even)\b/i,
  /\b(?:did|have|has)\s+(?:i|we)\s+(?:make|made|lose|lost|earn|earned|gain|gained)\b/i,
  // A POSSESSED rate is the user's own blended rate, not a market lookup. "apy"
  // is kept out of HOLDINGS_WORDS so market questions keep their intent, so
  // these first-person forms are matched explicitly instead.
  /\b(?:my|our)\s+(?:net\s+|blended\s+|current\s+|effective\s+)?(?:apy|apr|yield|rate|return)s?\b/i,
  /\bwhat\s+(?:apy|apr|yield|rate)\s+(?:am|are)\s+(?:i|we)\b/i,
  /\b(?:apy|apr|yield|rate)\s+(?:am|are)\s+(?:i|we)\s+(?:getting|earning|paying|on)\b/i,
  /\bhow much\s+(?:interest|apy|yield)\s+(?:am|are)\s+(?:i|we)\s+(?:paying|earning|getting)\b/i,
]

const RISK_PATTERNS = [
  /\b(?:will|would|could|can|am|are)\s+(?:i|we)\s+(?:get\s+)?liquidat(?:ed|ion)?\b/i,
  /\b(?:my|our)\s+(?:liquidation|health factor|risk|ltv|buffer)\b/i,
  /\b(?:liquidation|health factor)\s+(?:risk|status|chance|probability)\b/i,
  // Survival framing that never says "liquidated": "Will I make it with this
  // loop?", "am I going to be ok?", "is my position gonna blow up?".
  /\b(?:will|would|can|could|am|are|is)\b.{0,24}\b(?:i|we|my|our)\b.{0,40}\b(?:make it|survive|(?:be )?ok(?:ay)?|(?:be )?fine|(?:be )?safe|(?:be )?alright|hold up|blow ?up|underwater|get wrecked|get rekt|margin ?call)\b/i,
  /\bhow (?:risky|safe|exposed|healthy)\b.{0,24}\b(?:is|am|are)?\s*(?:my|our|i|we)\b/i,
  // "Which position is closest to liquidation?" names no "my": it went out with no tools and was answered from the
  // chat's history or not at all.
  /\b(?:closest|nearest|near|close|closer)\s+to\s+(?:being\s+)?liquidat\w*/i,
  /\b(?:lowest|worst|weakest)\s+health(?:\s*factor)?\b/i,
  /\b(?:riskiest|most at risk|most risky|least safe|least healthy)\b/i,
]

/** Forward-looking earnings language: answered by the engine snapshot's
 * projections, not by a balance read. */
const PROJECTION_PATTERN =
  /\b(?:will (?:i|we) (?:earn|make|get)|going to (?:earn|make)|projected|projection|forecast|over (?:a|the) (?:year|month|week)|in (?:a|one) year|per year|annually|next (?:year|month|week)|by (?:year|month) end|compounded?|over time)\b/i

const STRESS_PATTERNS = [
  /\bwhat (?:happens|if)\b/i,
  /\b(stress|shock|drops?|dropped|falls?|fell|crash(?:es|ed)?|dumps?|dumped|tanks?|depeg\w*|price change|downside|worst ?case|black ?swan|bear ?case|scenario|simulate|sensitivity|-\d+ ?%|\d+ ?% ?(?:drop|down|crash|decline))\b/i,
]

/** AMM/DEX venues — these denote a *pool* question. Lending venues are listed
 * separately in LENDING_VENUE_WORDS so "morpho rates" is not read as a pool. */
/** An explicit scenario ask. In this app that means "what does this do to MY
 * position", so it stress-tests rather than becoming a market lookup. */
const SCENARIO_VERB_PATTERN =
  /\b(?:stress ?test|simulate|simulation|scenario|worst ?case|bear ?case|black ?swan|downside|sensitivity)\b/i
const WHAT_IF_PATTERN = /\bwhat (?:happens |would happen )?if\b/i
const MOVE_PATTERN = /\b(?:drops?|dropped|falls?|fell|crash(?:es|ed)?|dumps?|dumped|tanks?|depegs?|-?\d+ ?%)\b/i

const DEX_WORDS =
  "uniswap|uni ?v[234]|curve|balancer|beethoven|aerodrome|velodrome|sushiswap|pancakeswap|camelot|trader ?joe|quickswap|thena|ramses|maverick|ekubo|swapx|spookyswap|spiritswap|raydium|meteora|lifinity|thruster|syncswap"

const LENDING_VENUE_WORDS =
  "aave|compound|morpho|spark|euler|silo|fluid|radiant|benqi|venus|moonwell|granary|seamless|sonne|notional|maple|gearbox|instadapp|dolomite|zerolend|ironclad|lodestar|kamino|marginfi"

/** Assets people name. Every path that uses this also requires a market signal
 * (price/rate/yield/...), so a bare token mention never forces a market read. */
const TOKEN_WORDS =
  "btc|bitcoin|eth|ethereum|weth|steth|wsteth|reth|weeth|cbeth|ezeth|rseth|oeth|frxeth|sfrxeth|wbtc|cbbtc|tbtc|lbtc|solvbtc|sol|solana|avax|avalanche|matic|polygon|bnb|arb|arbitrum|optimism|blast|scroll|linea|zksync|starknet|strk|mantle|metis|celo|gnosis|fantom|sonic|sei|sui|aptos|celestia|injective|atom|cosmos|polkadot|cardano|ripple|xrp|doge|dogecoin|shib|pepe|bonk|" +
  "usdc|usdt|tether|dai|gho|usde|susde|pyusd|fdusd|rlusd|usdg|usds|frax|frxusd|sfrxusd|crvusd|lusd|tusd|usdp|usdd|eurc|eurs|eure|paxg|xaut|" +
  "aave|uni|link|chainlink|crv|cvx|convex|bal|aura|ldo|lido|mkr|maker|snx|synthetix|comp|morpho|pendle|gmx|gns|hyperliquid|dydx|jupiter|ethena|ena|eigen|eigenlayer|ethfi|renzo|kelp|puffer|swell|rpl|rocketpool|fxs|cake|velo|aero|radiant|silo|euler|ondo|" +
  "tokens?|coins?|assets?|stablecoins?|altcoins?|memecoins?"

const TOKEN_PATTERN = new RegExp(`\\b(?:${TOKEN_WORDS})\\b`, "i")

const POOL_PATTERNS = [
  /\b(pools?|liquidity|volume|fee tier|ticks?|in range|out of range|weighting|weights|lp yields?|lp tokens?|concentrated liquidity|impermanent loss|amm|swap fees?|depth|slippage|price impact|pair|trading pair)\b/i,
  new RegExp(`\\b(?:${DEX_WORDS})\\b`, "i"),
]

const MARKET_PATTERNS = [
  new RegExp(`\\b(?:${TOKEN_WORDS})\\b`, "i"),
  new RegExp(`\\b(?:${LENDING_VENUE_WORDS})\\b`, "i"),
  /\b(price|worth|trading at|borrow rate|supply rate|apr|apy|utilization|market)\b/i,
]

const TOKEN_PRICE_LOOKUP_PATTERN = /\b(price|prices|worth|quote|cost)\b/i

// A market-data request needs a real data signal (price, rate, yield, TVL,
// volume, market cap, etc.), not merely a token or protocol name. Without this,
// "who created aave" or "is aave safe" name a token but ask for no market data,
// yet still render an unrequested price chart and market table.
const MARKET_SIGNAL_PATTERN =
  /\b(price|prices|priced|worth|trading at|quote|quotes|cost|apr|apy|apys|yield|yields|rate|rates|utilization|tvl|liquidity|volume|market|markets|market cap|marketcap|fdv|supply cap|borrow cap|depth|spread|premium|discount|funding rate|basis|emissions|incentives|best|highest|cheapest|deepest)\b/i

const EDUCATION_PATTERNS = [
  /\b(explain|explains?|what is|what are|what does|whats|how does|how do|how to|how might|how would|how could|why does|why is|methodology|work|works|meaning|means|definition|difference between|tell me about|walk me through|teach|learn|guide|tutorial|docs?|documentation)\b/i,
  /\b(avana|lp collateral|health factor|ltv|liquidation threshold|oracle|aave hub)\b/i,
]

/** DeFi/web3 subject matter, used to keep an explanation on the knowledge tool. */
const PROTOCOL_TOPIC_PATTERN = new RegExp(
  "\\b(?:avana|amm|apy|apr|borrow\\w*|collateral\\w*|crypto|defi|dex|cex|health ?factor|impermanent ?loss|lend\\w*|liquidat\\w*|lp|ltv|markets?|oracles?|pools?|positions?|stak\\w*|restak\\w*|lst|lrt|liquid ?staking|stablecoins?|tokens?|yields?|farming|vaults?|strateg\\w*|autocompound\\w*|compound\\w*|leverage\\w*|loop\\w*|fold\\w*|delta ?neutral|basis|funding ?rate|perps?|perpetuals?|options?|structured|rwa|tokeni[sz]ed|treasur\\w*|points?|airdrops?|emissions|incentives|bribes|gauges?|boost\\w*|mev|slippage|gas|fees?|bridge\\w*|l1|l2|rollups?|validators?|nodes?|smart ?contracts?|audits?|exploits?|rug ?pulls?|tvl|utilization|reserve ?factor|e-?mode|isolation ?mode|supply ?cap|borrow ?cap|debt ?ceiling|kink|interest ?rate ?model|flash ?loans?|liquidity ?mining|withdrawal ?queue|cooldown|slashing|epochs?|wallets?|custody|self-?custody|seed ?phrase|private ?key|gas ?fees?|hubs?|spokes?|hub ?assets?|spoke ?reserves?|risk ?premium|add ?cap|draw ?cap|caps?|caps? ?reached|liquidation ?(?:config|bonus|penalty|threshold|fee)|close ?factor|collateral ?risk|price ?source|paused|frozen|halted|deactivated|borrowable|receive ?shares|shares|dynamic ?reserve ?config|reserve ?listings?|asset ?listings?|interest ?rate ?(?:strategy|data)|ir ?strategy|position ?manager|access ?manager|config ?engine|governance ?payload|payloads?|aip|proposals?|tokeni[sz]ation ?spoke|reinvestment ?controller|liquidity ?fee|fee ?receiver|executor|guardian|roles?|" +
    DEX_WORDS +
    "|" +
    LENDING_VENUE_WORDS +
    ")\\b",
  "i",
)

/**
 * A first-person money question in the app's other 12 languages. The patterns above are English only, so "¿Cuánto tengo
 * depositado en Earn y qué APY estoy ganando?" was read as a market question and answered with market rows. Latin words are matched whole; CJK has no spaces, so its pronouns match anywhere.
 */
const FOREIGN_PERSONAL_PATTERN = new RegExp(
  "(?<![\\p{L}])(?:" +
    // es, pt, fr, de, nl, tr, id
    "mi|mis|tengo|tenemos|estoy|estamos|nuestr[oa]s?|puedo|meu|meus|minhas?|tenho|temos|estou|posso|noss[oa]s?|mon|mes|j['\u2019]ai|je|notre|nos|puis-je|mein(?:e[nmrs]?)?|ich|habe|unser(?:e[nmrs]?)?|mijn|ik|heb|onze|benim|bende|elimde|borcum|cüzdanım|pozisyonum|pozisyonlarım|yatırdım|yatırdığım|kazancım|saya|aku|punya|" +
    // ru, ar, hi
    "мой|моя|мои|моё|моих|моего|меня|мне|я|لدي|عندي|أنا|لي|मेरा|मेरी|मेरे|मैं|मुझे" +
    ")(?![\\p{L}])|[我私僕俺]|自分|(?<![\\p{L}])(?:내|제|나의|저의|저는|나는|제가|내가)",
  "iu",
)

/**
 * A question written in another language than English: any of the app's other 12 languages' first-person words, or a
 * letter outside plain English. A turn carrying the asker's positions answers it with them whatever its words
 * ("Quel taux je paie sur mes emprunts" was told "Je n'ai pas accès à vos emprunts").
 */
export function isNonEnglishPrompt(message: string): boolean {
  return FOREIGN_PERSONAL_PATTERN.test(message) || /[^\u0000-\u024f\s\p{P}\p{S}\p{N}\p{M}]|[àâçéèêëîïôûùüÿœæñáíóúãõäößışğ]/iu.test(message)
}

/** Holdings words in those languages, plus the product names the app shows in every language. */
const FOREIGN_HOLDINGS_PATTERN = new RegExp(
  "(?<![\\p{L}])(?:earn|lend|borrow|loop|umbrella|apy|apr|lps?|depositad\\p{L}*|deposit\\p{L}*|dépos\\p{L}*|saldo|solde|cartera|carteira|billetera|portefeuille|portfolio|wallet|posici\\p{L}*|posiç\\p{L}*|position\\p{L}*|positie\\p{L}*|pozisyon\\p{L}*|posisi|préstamos?|empréstimos?|prêts?|kredit\\p{L}*|lening\\p{L}*|pinjaman|deuda|dívida|dette|schulden|schuld|borç\\p{L}*|utang|colateral|garantía|ganando|ganhando|gagne\\p{L}*|verdien\\p{L}*|kazan\\p{L}*|invertid\\p{L}*|investi\\p{L}*|eingezahlt|gestort|yatır\\p{L}*|setor\\p{L}*|guthaben|bakiye|dompet\\p{L}*|cüzdan\\p{L}*|health factor|emprunt\\p{L}*|empresti\\p{L}*|emprest\\p{L}*|prestad\\p{L}*|pedí|pedi|geliehen|geleend|ödünç|dipinjam|pinjam\\p{L}*|taux|tasas?|taxas?|zins\\p{L}*|rente\\p{L}*|faiz\\p{L}*|bunga|intérêts?|intereses|interés|juros|paie|paye\\p{L}*|pago|pagando|pagar|zahle\\p{L}*|betaal\\p{L}*|öd\\p{L}*|bayar\\p{L}*|santé|salud|saúde|gesundheitsfaktor|gezondheidsfactor|sağlık|kesehatan|rendement\\p{L}*|rendimiento\\p{L}*|rendimento\\p{L}*|rendite|getiri\\p{L}*|imbal\\p{L}*|staked?|stak\\p{L}*|apost\\p{L}*|actividad|atividade|activité|aktivität|activiteit|aktivite|aktivitas|transa\\p{L}*|ставк\\p{L}*|процент\\p{L}*|плач\\p{L}*|занял\\p{L}*|заём\\p{L}*|займ\\p{L}*|кредит\\p{L}*|здоровь\\p{L}*|актив\\p{L}*|сделк\\p{L}*|فائدة|معدل|أدفع|ادفع|اقترض\\p{L}*|الصحة|نشاط|معاملات|ब्याज|दर|चुका\\p{L}*|उधार|गतिविधि|लेनदेन|баланс\\p{L}*|кошел\\p{L}*|позици\\p{L}*|долг\\p{L}*|депозит\\p{L}*|вложен\\p{L}*|заработ\\p{L}*|رصيد|محفظ\\p{L}*|مركز|مراكز|قرض|دين|إيداع|أودع\\p{L}*|बैलेंस|वॉलेट|पोजीशन|जमा|ऋण|कर्ज|कमा\\p{L}*)(?![\\p{L}])|余额|钱包|仓位|持仓|存入|存了|借款|借了|债务|收益|赚|利率|利息|支付|健康因子|活动|交易|质押|贷款|残高|ウォレット|ポジション|預け|借入|借り|収益|稼|金利|利息|払|ヘルスファクター|健全性|履歴|取引|ステーク|잔액|지갑|포지션|예치|대출|부채|수익|이자|금리|지불|건강|활동|거래|스테이킹",
  "iu",
)

const GREETING_PATTERN =
  /^(?:(?:good\s+)?(?:morning|afternoon|evening)|(?:hi|hello|hey|yo|sup)(?:\s+(?:there|avana))?|what(?:'s| is)\s+up)[!.?\s]*$/i

function isAskAIClarificationPrompt(message: string) {
  return /^(?:\?|huh\??|what\??|why\??|how so\??)$/i.test(message.trim())
}

function isAskAIGreeting(message: string) {
  return GREETING_PATTERN.test(message.trim())
}

function matchesAny(message: string, patterns: RegExp[]) {
  return patterns.some((pattern) => pattern.test(message))
}

/**
 * Advisory local semantic routing. Conversation scope is decided by Luna with
 * history; deterministic validation here is limited to empty/oversized input.
 */
export function classifyAskAIDomain(message: string): DomainResult {
  const normalized = message.trim().replace(/\s+/g, " ")
  // Only the storage bound the send already enforces: a 2,000 here routed every longer question (a long quote-reply
  // included) to "unsupported", with no tools, after the 2,000 cap went.
  if (!normalized || normalized.length > ASK_AI_CONFIG.maxInputCharacters) {
    return { allowed: false, category: "unsupported", intent: "unsupported", confidence: 1 }
  }

  if (isAskAIGreeting(normalized)) {
    return { allowed: true, category: "avana", intent: "education", confidence: 0.99 }
  }

  // "If ETH drops 30%, what happens to my health factor?" names a price move: a stress test. Read first as a health
  // factor question, it got the plain risk read and answered that it could not run the stress.
  if (
    shocksFromPrompt(normalized).length > 0 &&
    (WHAT_IF_PATTERN.test(normalized) || /^\s*if\b/i.test(normalized) || SCENARIO_VERB_PATTERN.test(normalized) || PERSONAL_SUBJECT_PATTERN.test(normalized))
  ) {
    return { allowed: true, category: "position_risk", intent: "stress_test", confidence: 0.99 }
  }

  if (matchesAny(normalized, RISK_PATTERNS)) {
    return { allowed: true, category: "position_risk", intent: "risk", confidence: 0.99 }
  }

  if (matchesAny(normalized, POSITION_PATTERNS)) {
    if (
      /\b(borrow another|borrow more|additional borrow|can i borrow|how much can i borrow|borrow(?:ing)? (?:capacity|power)|how much more can i (?:borrow|draw|take)|take out (?:more|another)|top up my (?:loan|borrow|debt)|increase my (?:loan|borrow|debt|leverage))\b/i.test(
        normalized,
      )
    ) {
      return { allowed: true, category: "defi_lending", intent: "borrow_simulation", confidence: 0.98 }
    }
    if (matchesAny(normalized, STRESS_PATTERNS)) {
      return { allowed: true, category: "position_risk", intent: "stress_test", confidence: 0.98 }
    }
    if (RISK_TOPIC_PATTERN.test(normalized)) {
      return { allowed: true, category: "position_risk", intent: "risk", confidence: 0.98 }
    }
    return { allowed: true, category: "avana", intent: "position", confidence: 0.97 }
  }

  if (FOREIGN_PERSONAL_PATTERN.test(normalized) && FOREIGN_HOLDINGS_PATTERN.test(normalized)) {
    return { allowed: true, category: "avana", intent: "position", confidence: 0.9 }
  }

  // A scenario question is about the user's own position here, so stress-test it
  // instead of letting "market"/"crashes" pull it into a market lookup or, with
  // no market signal at all, into `unsupported` with no tools.
  if (
    SCENARIO_VERB_PATTERN.test(normalized) ||
    (WHAT_IF_PATTERN.test(normalized) &&
      (MOVE_PATTERN.test(normalized) || TOKEN_PATTERN.test(normalized) || HOLDINGS_TOPIC_PATTERN.test(normalized)))
  ) {
    return { allowed: true, category: "position_risk", intent: "stress_test", confidence: 0.9 }
  }

  // An explicit token quote wins over a protocol name that also denotes a DEX.
  // Without this, "Uniswap token price" is misrouted as a pool lookup.
  if (matchesAny(normalized, MARKET_PATTERNS) && TOKEN_PRICE_LOOKUP_PATTERN.test(normalized)) {
    return { allowed: true, category: "crypto_market", intent: "market", confidence: 0.98 }
  }

  // Explanations about Avana's treatment of LPs, DEX positions, valuation, and
  // liquidation come from the protocol corpus, not from a live pool snapshot.
  if (
    matchesAny(normalized, EDUCATION_PATTERNS) &&
    /\b(avana|collateral|liquidat|oracle|valuation|value|health factor|ltv|position|positions)\b/i.test(normalized)
  ) {
    return {
      allowed: true,
      category: /\bavana\b/i.test(normalized) ? "avana" : "protocol_education",
      intent: "education",
      confidence: 0.97,
    }
  }

  if (matchesAny(normalized, POOL_PATTERNS)) {
    return {
      allowed: true,
      category: "dex_pool",
      intent: /\bcompare\b/i.test(normalized) ? "comparison" : "pool",
      confidence: 0.96,
    }
  }

  // A bare "aave" mention is NOT a market-data request: compare/education keep their own
  // intents, only a real market signal takes the market-card path, and anything else ("who
  // created aave") falls through — otherwise the turn renders an unrequested price chart.
  if (/\baave\b/i.test(normalized)) {
    if (/\bcompare\b/i.test(normalized))
      return { allowed: true, category: "aave", intent: "comparison", confidence: 0.97 }
    if (matchesAny(normalized, EDUCATION_PATTERNS))
      return { allowed: true, category: "aave", intent: "education", confidence: 0.97 }
    if (MARKET_SIGNAL_PATTERN.test(normalized))
      return { allowed: true, category: "aave", intent: "market", confidence: 0.97 }
  }

  // A market-data request needs a real signal (price/rate/yield/TVL/etc.), so a
  // bare token name alone falls through to conversational handling below. An
  // education-framed protocol question keeps its educational intent even when it
  // mentions a market word ("how might markets react?", "explain APY"); those are
  // answered from knowledge, not a live market card.
  if (
    MARKET_SIGNAL_PATTERN.test(normalized) &&
    !(matchesAny(normalized, EDUCATION_PATTERNS) && PROTOCOL_TOPIC_PATTERN.test(normalized))
  ) {
    return {
      allowed: true,
      category: "crypto_market",
      intent: /\bcompare\b/i.test(normalized) ? "comparison" : "market",
      confidence: 0.94,
    }
  }

  if (matchesAny(normalized, EDUCATION_PATTERNS) && PROTOCOL_TOPIC_PATTERN.test(normalized)) {
    return {
      allowed: true,
      category: /\bavana\b/i.test(normalized) ? "avana" : "protocol_education",
      intent: "education",
      confidence: 0.94,
    }
  }

  // Safety net, deliberately LAST so market/pool/education keep their own intents. A
  // first-person money question must never reach `unsupported`: that plans zero tools, and the
  // model then answers from nothing ("I don't have a portfolio balance") for a funded wallet.
  if (
    (PERSONAL_SUBJECT_PATTERN.test(normalized) &&
      (HOLDINGS_TOPIC_PATTERN.test(normalized) || PROJECTION_PATTERN.test(normalized))) ||
    SELF_NOUN_PATTERN.test(normalized)
  ) {
    const risky = RISK_TOPIC_PATTERN.test(normalized)
    return {
      allowed: true,
      category: risky ? "position_risk" : "avana",
      intent: risky ? "risk" : "position",
      confidence: 0.8,
    }
  }

  return { allowed: true, category: "unsupported", intent: "unsupported", confidence: 0.5 }
}

/**
 * Every tool registered on the Ask AI agent. A turn is routed to the smallest subset that can
 * answer it, so a price question never loads the portfolio/risk tools.
 */
type AskAIToolName =
  | AaveModelTool
  | "web_search"
  | "price_chart"
  | "search_avana_knowledge"
  | "read_portfolio"
  | "read_borrow_capacity"
  | "read_position_risk"
  | "read_engine_snapshot"
  | "simulate_borrow"
  | "stress_position"
  | "search_markets"
  | "read_pool_metrics"
  | "read_activity"
  | "propose_action"
  | "propose_swap"
  | "create_checkin"
  | "list_checkins"
  | "update_checkin"

export type AskAIModelTier = "fast" | "reasoning"

type AskAITurnRoute = {
  category: AskAIDomainCategory
  intent: AskAIIntent
  confidence: number
  /** The only tools the model may call this turn (AI SDK `activeTools`). */
  tools: AskAIToolName[]
  /** "none" when no tools are needed, so the model answers in a single step. */
  toolChoice: "auto" | "none" | { type: "tool"; toolName: AskAIToolName }
  /** Upper bound on tool/generation steps (AI SDK `stopWhen`). */
  maxSteps: number
  /** Cheap model for simple lookups; the reasoning model for risk analysis. */
  modelTier: AskAIModelTier
}

/**
 * Applies the wallet's Ask AI choices to a routed turn: "fast" or "thorough" pin the fast or reasoning tier ("auto"
 * keeps the router's), and `aaveData: false` removes the Aave tools, leaving the rest of the route as it was.
 */
export function applyAskAITurnPreferences(
  route: AskAITurnRoute,
  prefs: { model?: "auto" | "fast" | "thorough"; aaveData?: boolean },
): AskAITurnRoute {
  const modelTier: AskAIModelTier = prefs.model === "fast" ? "fast" : prefs.model === "thorough" ? "reasoning" : route.modelTier
  if (prefs.aaveData !== false) return { ...route, modelTier }
  const tools = route.tools.filter((tool) => !(AAVE_MODEL_TOOLS as readonly string[]).includes(tool))
  if (tools.length === route.tools.length) return { ...route, modelTier }
  const toolChoice: AskAITurnRoute["toolChoice"] = tools.length === 1 ? { type: "tool", toolName: tools[0]! } : tools.length > 1 ? "auto" : "none"
  return { ...route, tools, toolChoice, maxSteps: tools.length === 0 ? 1 : route.maxSteps, modelTier }
}

export function toolChoiceForAskAIStep(route: AskAITurnRoute, stepNumber: number): AskAITurnRoute["toolChoice"] {
  // The last step always writes the answer: a tool call there ended the turn with no prose (an answer
  // of tool steps only, "Used 1 tool" and nothing under it).
  if (route.maxSteps > 1 && stepNumber >= route.maxSteps - 1) return "none"
  if (stepNumber === 0) return route.toolChoice
  if (route.tools.some((tool) => (AAVE_MODEL_TOOLS as readonly string[]).includes(tool))) return "none"
  return route.tools.length > 0 ? "auto" : "none"
}

// Web search is never a substitute for a Convex tool: prices, pools, balances and risk come
// from Convex. This pattern covers recent public events and recency cues, and routeAskAITurn
// honors it ONLY for otherwise-unsupported turns, so "price right now" still uses Convex.
const NEWS_EVENT_PATTERN =
  /\b(news|headlines?|announc(?:e|ed|ement|ing)|breaking|events?|what happened|happening|going on|latest|recently|trending|hacks?|hacked|exploits?|exploited|attacks?|attacked|breach(?:es|ed)?|drained|rug ?pulls?|rugged|vulnerabilit(?:y|ies)|incidents?|this week|this month|right now)\b/i

/**
 * A question only today's news answers: "why did ETH drop today", "latest on Aave", "Fed rates news", in the app's 13
 * languages. These get web search (finance sources first) whatever else they name; a plain price or rate question
 * with a recency word ("ETH price right now") stays on the cached market data.
 */
const STRONG_NEWS_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}])(?:" +
    "news|headlines?|breaking|announc(?:e|ed|ement|ements)|press release|" +
    "why (?:did|is|are|has|was|were|does|do)\\b[^?]{0,50}(?:drop|dump|fall|fell|falling|crash|pump|rise|rising|rally|surge|spike|tank|move|moving|up|down|so high|so low|red|green)\\w*|" +
    "(?:hack|hacked|exploit|exploited|drained|rug ?pull(?:ed)?|depeg(?:ged)?)\\b[^?]{0,30}(?:today|yesterday|this week|recently|just|latest)|" +
    "fomc|fed (?:meeting|decision|minutes|chair|rate|rates|cut|cuts|hike|hikes)|rate (?:cut|hike|decision)s?|cpi (?:print|report|data|today)|jobs report|nonfarm|etf (?:flows?|approvals?|news)|sec (?:lawsuit|charges?|approv\\w*|ruling)|" +
    "noticias|notícias|novedades|nouvelles|actualités|actualites|nachrichten|neuigkeiten|nieuws|haber(?:ler\\p{L}*|i)|son dakika|berita|kabar terbaru|новост\\p{L}*" +
    ")(?![\\p{L}\\p{N}])|أخبار|خبر|समाचार|ख़बर|खबर|新闻|新聞|消息|ニュース|뉴스|소식",
  "iu",
)

/** "What's going on with Bitcoin", "latest on Aave": news, unless the question asks for a price or a rate. */
const OPEN_NEWS_PATTERN =
  /\b(?:what happened|what(?:['\u2019]s| is) going on with|what(?:['\u2019]s| is) happening (?:with|to|in)|latest (?:on|about|with|from|updates?)|any updates? on|updates? on)\b/i
const QUOTE_PATTERN = /\b(?:prices?|rates?|apys?|aprs?|yields?|tvl|worth|cost)\b/i

export function isNewsRequest(message: string) {
  const text = normalizeAskAIPrompt(message)
  if (!STRONG_NEWS_PATTERN.test(text) && !(OPEN_NEWS_PATTERN.test(text) && !QUOTE_PATTERN.test(text))) return false
  // "Why did my health factor drop?" is about the user's own position, and Avana's own markets and docs answer
  // questions about Avana: never the news.
  return !(PERSONAL_SUBJECT_PATTERN.test(text) && HOLDINGS_TOPIC_PATTERN.test(text)) && !/\bavana\b/i.test(text)
}

/**
 * Deterministic, zero-cost turn router: it only decides how much machinery a turn may spend.
 * Topic scope (redirecting unrelated asks) belongs to the agent instructions, NOT here.
 */
const CHECKIN_PATTERN =
  /\b(alert|notify|remind|ping|warn|tell|text|message) me\b.{0,12}\b(when|if|once|as soon as)\b|\b(alert|notify|remind|ping|warn) me\b|\blet me know (when|if|once)\b|\bcheck[- ]?ins?\b|\bcheck in with me\b|\b(watch|monitor) (my|the|eth|btc|\w+ (price|rate))\b|\bset (up )?an? (alert|alarm|reminder|notification)\b/i
/** "Avísame cuando…", "Préviens-moi si…", "…低于1.5时提醒我": the same request in the app's other languages. */
const FOREIGN_CHECKIN_PATTERN =
  /(?<!\p{L})(?:av[ií]sa(?:me|r)?|av[ií]se(?:me)?|alértame|alertame|notifícame|pr[ée]viens|pr[ée]venez|avertis|alerte[- ]moi|notifie|benachrichtig\p{L}*|bescheid|warne mich|waarschuw|laat (?:me|mij) weten|me avis[ae]|alerta(?:-me)?|haber ver|uyar|bildirim|beri ?tahu|ingatkan|kabari|уведом\p{L}*|предупреди\p{L}*|сообщи\p{L}*|напомни\p{L}*|نبهني|نبّهني|أعلمني|أخبرني (?:عندما|إذا)|अलर्ट|सूचित)(?!\p{L})|जब.{0,60}बता|提醒|通知我|知らせ|通知して|アラート|면\s*알려|알림/iu
const SWAP_ACTION_PATTERN = /^(please\s+)?(swap|trade|convert|exchange)\s+[\d.]/i
const ACTION_PATTERN =
  /^(please\s+|i want to\s+|let'?s\s+|can you\s+|now\s+|ok(?:ay)?,?\s+|then\s+|and\s+)?(lend|supply|deposit|withdraw|borrow|repay|pledge|loop|stake|unstake|deleverage)\s+([\d.]+|all|my|some|max)\b/i
/**
 * "Loop ETH / GHO at 2x using 1 ETH": a Loop named by its pair, then a multiple or an amount. ACTION_PATTERN wants the
 * amount first, so this went to no tools and the answer said a card was below when none was.
 */
const LOOP_ACTION_PATTERN =
  /^(?:please\s+|i want to\s+|let'?s\s+|can you\s+|now\s+|ok(?:ay)?,?\s+|then\s+|and\s+)?(?:open\s+an?\s+|start\s+an?\s+)?loop\s+(?:on\s+|in\s+)?(?:my\s+)?[a-z][a-z0-9.]{1,9}\s*(?:\/|-|and)\s*[a-z][a-z0-9.]{1,9}\b.{0,60}?(?:\d+(?:\.\d+)?\s*x\b|\b(?:using|with|of)\s+\$?\d)/i
/**
 * "Open a 2x loop on USDC / USDT with 1,000 USDC": the multiple before the word loop. It went to no card, and the reply
 * said it could not open a loop from here.
 */
const LOOP_MULTIPLE_FIRST_PATTERN =
  /^(?:please\s+|i want to\s+|let'?s\s+|can you\s+|now\s+|ok(?:ay)?,?\s+|then\s+|and\s+)?(?:open|start)\s+an?\s+\d+(?:\.\d+)?\s*x\s+loop\s+(?:on\s+|in\s+)?(?:my\s+)?[a-z][a-z0-9.]{1,9}\s*(?:\/|-|and)\s*[a-z][a-z0-9.]{1,9}\b/i
/** "Add $500 to my ETH/USDT loop". */
const LOOP_ADD_PATTERN =
  /^(?:please\s+|i want to\s+|let'?s\s+|can you\s+|now\s+|ok(?:ay)?,?\s+|then\s+|and\s+)?(?:add|put)\s+(?:another\s+)?\$?\d[\d.,]*\s*[a-z]{0,10}\s.{0,20}\b(?:to|into|in)\b.{0,40}\bloop\b/i
/** "Open an ETH / USDC loop with $1,500": the pair before the word loop. */
const LOOP_PAIR_FIRST_PATTERN =
  /^(?:please\s+|i want to\s+|let'?s\s+|can you\s+|now\s+|ok(?:ay)?,?\s+|then\s+|and\s+)?(?:open|start|create)\s+(?:an?\s+)?(?:new\s+)?(?:\d+(?:\.\d+)?\s*x\s+)?[a-z][a-z0-9.]{1,9}\s*(?:\/|-|and)\s*[a-z][a-z0-9.]{1,9}\s+loop\b/i
/** "Loop ETH USDT at 2x with $500": the pair with only a space between. */
const LOOP_SPACED_PAIR_PATTERN =
  /^(?:please\s+|i want to\s+|let'?s\s+|can you\s+|now\s+|ok(?:ay)?,?\s+|then\s+|and\s+)?loop\s+(?:on\s+|in\s+)?(?:w?eth|w?btc|cbbtc|cbeth|reth|w?steth|weeth|usdc|usdt|gho|dai|usds|eurc|crvusd|aave|link|crv)\s+(?:w?eth|w?btc|cbbtc|cbeth|reth|w?steth|weeth|usdc|usdt|gho|dai|usds|eurc|crvusd|aave|link|crv)\b/i
/** The same request in another language ("用500 USDC循环 ETH/USDT 2x", "Haz un loop de ETH/USDT a 2x"), never a question. */
const LOOP_FOREIGN_PATTERN =
  /循环|循環|ループ|루프|لوب|लूप|(?<!\p{L})(?:haz|abre|abrir|abra|ouvre[rz]?|fais|öffne|eröffne|starte|mach\p{L}*|open|aç|buka|buat|открой|сделай|faça|faz|افتح|أنشئ|ابدأ)(?!\p{L}).*(?<!\p{L})(?:loop|луп|boucle)|(?<!\p{L})loop\p{L}*(?!\p{L}).*(?<!\p{L})(?:aç|başlat|yap|करो|करें|खोलो|खोलें|बनाओ|öffnen|machen|openen|abrir|открыть)(?!\p{L})/iu
const LOOP_FOREIGN_PAIR = /[a-z][a-z0-9.]{1,9}\s*\/\s*[a-z][a-z0-9.]{1,9}/i
/** "有没有 ETH/USDT 的循环市场", "¿Hay un loop de ETH/USDT?": whether a Loop market exists, read from the markets. */
const FOREIGN_LOOP_QUESTION =
  /有没有|有沒有|哪些|是否|ありますか|있나요|있어\?|있습니까|(?<!\p{L})(?:hay|existe|y a-t-il|il y a|gibt es|is er|zijn er|há|tem|var mı|adakah|apakah ada|есть ли|هل يوجد|هل هناك|क्या)(?!\p{L})/iu
const asksForeignLoopMarkets = (message: string) => FOREIGN_LOOP_QUESTION.test(message) && /loop|循环|循環|ループ|루프|لوب|लूप|луп|boucle/i.test(message)
const isForeignLoopRequest = (message: string) =>
  !asksForeignLoopMarkets(message) && LOOP_FOREIGN_PATTERN.test(message) && LOOP_FOREIGN_PAIR.test(message) && /\d/.test(message) && !/[?？؟]|吗|嗎|什么|多少|不要|ですか/.test(message)
export const isLoopRequest = (message: string) =>
  LOOP_SPACED_PAIR_PATTERN.test(message.trim()) || isForeignLoopRequest(message) || LOOP_PAIR_FIRST_PATTERN.test(message.trim()) || LOOP_ACTION_PATTERN.test(message.trim()) || LOOP_MULTIPLE_FIRST_PATTERN.test(message.trim()) || LOOP_ADD_PATTERN.test(message.trim())

/**
 * A risk question that also asks for the whole portfolio ("my net value, health factor and total borrowed? List each
 * kind of position"). The risk read alone holds only the loans: the answer gave collateral minus debt as the net value
 * and listed Borrow and Loop alone. Such a turn reads the portfolio too.
 */
const HOLDINGS_OVERVIEW_PATTERN =
  /\bnet ?(?:value|worth)\b|\btotal (?:value|balance)\b|\bportfolio\b|\b(?:each|every|all)\s+(?:kinds?|types?)\s+of\s+(?:positions?|holdings?)\b|\b(?:list|show|name|give)\b.{0,30}\b(?:each|every|all|my)\b.{0,20}\b(?:positions?|holdings?|products?)\b/i
export const asksHoldingsOverview = (message: string) => HOLDINGS_OVERVIEW_PATTERN.test(message)
/**
 * An Activity question that also asks about a holding ("How much GHO have I deposited in Earn, and what were my last 3
 * activities?"): the Activity read alone has no balances, and the answer said it could not see the Earn balance.
 */
export const asksHoldingsToo = (message: string) => PERSONAL_SUBJECT_PATTERN.test(message) && HOLDINGS_TOPIC_PATTERN.test(message)
/**
 * "How do I repay my GHO debt?", "help me withdraw my USDC", "I want to close my loop": the user asks to act on a
 * position they hold on Avana. Answered with the position read and the action's own card, never with instructions
 * for another app.
 */
const ACTION_HELP_PATTERN =
  /\b(how (?:do|can|would|should) i|help me|i (?:want|need|would like|'d like) to|let me|show me how to)\s+(?:\w+\s+){0,2}?(repay|pay (?:back|off|down)|withdraw|unstake|deleverage|close|unwind|remove|collect|claim)\b.{0,60}\b(my|the)\b/i
/** The ways people open a request: "can you", "please", "I want to", "let's", "how do I". */
const REQUEST_OPENING =
  "(?:(?:please|hey|hi|ok(?:ay)?|now|so|and|then|yes|avana)[,!]?\\s+)*(?:(?:can|could|would|will) (?:you|i|we)\\s+|i(?:['\u2019]d| would) like (?:you )?to\\s+|i (?:want|need)(?: you)?(?: to)?\\s+|i wanna\\s+|let['\u2019]?s\\s+|help me(?: to)?\\s+|how (?:do|can|would) i\\s+|go ahead and\\s+)?(?:please\\s+|just\\s+|also\\s+)*"
/**
 * "Can you pledge the LP that I have", "pledge my USDC/USDT LP", "use my LP as collateral": a request to pledge an LP
 * the wallet holds. Its card opens on that LP (lib/askAI/pledge.ts), with no market id asked of the user or the model.
 */
const PLEDGE_REQUEST_PATTERN = new RegExp(
  // "Borrow 100 GHO against my USDC/DAI LP" pledges that LP on the Borrow card: the LP is found the same way.
  `^${REQUEST_OPENING}(?:(?:pledge|collaterali[sz]e)\\b(?!\\s+(?:fees?|mean|work)\\b)|(?:use|put up|post|add)\\s.{1,60}\\bas (?:my )?collateral\\b|(?:add|top up|increase|post)\\s+(?:more\\s+|some\\s+)?(?:collateral|an? lp)\\b|borrow\\s+\\$?\\d.{0,40}\\bagainst (?:my|the|that|this|one of my)\\b.{0,40}\\b(?:lps?|liquidity|pool|position)\\b)`,
  "i",
)
/** "Pon mi LP USDC/USDT como garantía", "抵押我的 USDC/USDT LP", "LP'mi teminat olarak yatır": the same request elsewhere. */
const FOREIGN_PLEDGE_PATTERN =
  /(?<!\p{L})(?:(?:como|en|als|in als|sebagai|в) (?:garant[ií]a|colateral|garantie|sicherheit|onderpand|jaminan|agunan|залог)|teminat (?:olarak|göster\p{L}*|ver)|jaminkan|залож\p{L}*|ارهن|रेहन|गिरवी)(?!\p{L})|抵押|質押我|担保に|담보로/iu
const FOREIGN_NOT_A_REQUEST = /[?？؟¿]|吗|嗎|什么|多少|哪些|不要|ですか|かな|나요|(?<!\p{L})(?:no|nicht|niet|pas|não|не|jangan|मत|لا)(?!\p{L})/iu
export const isPledgeRequest = (message: string) =>
  PLEDGE_REQUEST_PATTERN.test(message.trim()) ||
  (FOREIGN_PLEDGE_PATTERN.test(message) && /(?<![a-z])lps?(?![a-z])/i.test(message) && !FOREIGN_NOT_A_REQUEST.test(message))
/** "How much can I borrow if I pledge it", "what do I get for pledging my LP", "how much against my LP". */
const PLEDGE_WORTH_PATTERN =
  /\b(?:if|when|once|after) (?:i|we) (?:pledge|pledged|put up|post)\b|\b(?:if|when|once) (?:i|we) use\b.{1,60}\bcollateral\b|\bpledging\b.{0,60}\b(?:my|it|them|all|everything)\b|\bborrow\b.{0,60}\bagainst (?:my|it|them|that|this|the|all)\b/i
/** "Which LPs can I pledge", "what can I use as collateral", "do I have unpledged LPs". */
const PLEDGEABLE_PATTERN =
  /\b(?:which|what|any|list|show)\b.{0,60}\b(?:can|could|should|may|do|have) (?:i|we)\b.{0,30}\b(?:pledge|collateral|borrow against)\b|\b(?:can|could) be pledged\b|\b(?:unpledged|not pledged|pledgeable)\b|\b(?:my|our|i have|i own|i hold)\b.{0,30}\b(?:lps?|liquidity|pool positions?)\b|\b(?:which|what|any|how many)\b.{0,20}\b(?:lps?|liquidity positions?|pool positions?)\b.{0,20}\b(?:do|have|can) (?:i|we)\b|\b(?:lps?|liquidity positions?|pool positions?)\b.{0,20}\b(?:i|we) (?:can|could|have|own|hold)\b/i
/**
 * "Which LPs and stakes do I hold", "what do I have here": a list of what the wallet holds, answered from the
 * portfolio read even when the same question goes on to ask about borrowing (routed to a borrow
 * simulation, it said the wallet had no Umbrella stakes).
 */
const HELD_LIST_PATTERN =
  /\b(?:which|what)\b.{0,40}\b(?:do|did) (?:i|we) (?:hold|have|own)\b|\b(?:list|show)\b.{0,20}\b(?:my|our)\b.{0,30}\b(?:lps?|stakes?|positions?|holdings?)\b/i
/**
 * "What is the best borrow rate right now?", "today's highest supply APY": a live rate, read from the markets. The
 * "what is" made it an explanation, answered from the docs, which carry no rates.
 */
const LIVE_RATE_PATTERN =
  /\bwhat\b.{0,20}\bcost\b.{0,20}\bborrow\b|\bhow (?:much|expensive)\b.{0,40}\b(?:to borrow|borrow(?:ing)? costs?)\b|\bcost(?:s)? (?:me )?to borrow\b|\b(?:best|lowest|cheapest|highest|top|current|latest|today['\u2019]?s)\b.{0,40}\b(?:rates?|aprs?|apys?|yields?|borrow(?:ing)? costs?)\b|\bwhat(?:['\u2019]s| is| are)\s+the\s+(?:[a-z0-9.]{2,10}\s+){0,2}(?:supply|supplying|borrow(?:ing)?|lending|deposit|earn|savings)\s+(?:rates?|aprs?|apys?|yields?)\b|\b(?:rates?|aprs?|apys?|yields?)\s+(?:on|in|for)\s+(?:avana\s+)?(?:earn|borrow|loops?)\b|\b(?:rates?|aprs?|apys?|yields?)\b.{0,24}\b(?:right now|today|currently|at the moment)\b|\b(?:cheapest|best|lowest[- ]cost)\s+(?:place|spot|spoke|market|venue|way)s?\s+to\s+(?:borrow|lend|earn|supply|deposit)\b|\bwhat\s+(?:does|do|would|will)\s+(?:avana\s+)?(?:earn|savings|a\s+loop|loops?|lending|deposits?|[a-z0-9.]{2,10}\s+deposits?)\s+pay\b|\b(?:earn|savings|loops?)\s+pays?\b.{0,24}\b(?:on|for)\b|\bwhich\s+(?:loops?|markets?|assets?|spokes?|pools?)\b.{0,30}\b(?:pays?|earns?|yields?|cheapest|lowest|highest|most|best)\b|\b(?:costs?|price)\s+(?:of|to)\s+borrow(?:ing)?\b|\b(?:draw caps?|utili[sz]ation)\b.{0,40}\b(?:spokes?|borrow\w*)\b|\b(?:spokes?|borrow\w*)\b.{0,40}\b(?:draw caps?|utili[sz]ation)\b/i
/**
 * "What is the best Loop right now?", "top Earn market", "highest USDC loop": a ranking of live markets with no rate
 * word, read from the markets. Its "what is" made it an explanation, answered from the docs, which carry no figures
 * ("I can't identify the best Loop right now"). "Best way", "best practice" stay as they were.
 */
const BEST_MARKET_PATTERN =
  /\b(?:best|top|highest|lowest|cheapest)\s+(?!way\b|practice\b|time\b)(?:[a-z0-9./-]{2,12}\s+){0,2}(?:loops?|earn(?:\s+markets?)?|borrow\s+markets?|lend(?:ing)?\s+markets?|markets?|spokes?)\b/i
/** "What is an LP", "how does pledging work": answered from the docs, never from the wallet. */
const EXPLAINS_PATTERN = /\b(?:what does|how does|how do(?:es)? \w+ work|explain|what(?:'s| is) an?|what are (?:lps?|liquidity))\b/i
/**
 * "What was my last transaction", "my last 3 activities", "what did I do today", "show my activity", "recent activity".
 * Plurals count ("activities" fell through to no tool and the answer said it could not see Activity).
 */
const ACTIVITY_NOUN = "(?:transactions?|txs?|actions?|trades?|swaps?|activit(?:y|ies)|moves?)"
const ACTIVITY_PATTERN = new RegExp(
  [
    `\\b(?:my|our)\\b.{0,20}\\b(?:last|latest|recent|previous|past)\\b.{0,20}\\b${ACTIVITY_NOUN}\\b`,
    `\\b(?:my|our)\\b.{0,12}\\b(?:activit(?:y|ies)|transactions?|txs|(?:transaction|swap|activity) history)\\b`,
    `\\bwhat (?:did|have) (?:i|we) (?:just |recently )?(?:do|done)\\b`,
    `^(?:show |list |see )?(?:the |my )?(?:last|latest|recent)\\s+(?:\\d{1,2}\\s+)?(?:transactions?|activit(?:y|ies))\\b`,
  ].join("|"),
  "i",
)
/** "Close my loop", "collect my fees", "remove the LP I pledged": acts on what the wallet holds, so it is read first. */
const HELD_ACTION_PATTERN = new RegExp(
  `^${REQUEST_OPENING}(?:close|unwind|exit|remove|unpledge|collect|claim|pay (?:back|off|down))\\s.{0,60}\\b(?:loops?|lps?|liquidity|collateral|position|fees|debts?|loans?|borrow)\\b`,
  "i",
)
/** Things Avana does not do: bridging, sending to an address, perps, NFTs, other networks. Answered in one step. */
export const UNSUPPORTED_ACTION_PATTERN =
  /\b(bridge|bridging|cross[- ]chain)\b|\b(send|transfer|wire)\b.{0,40}\b(to (?:0x[0-9a-f]{4,}|\S+\.eth|my (?:friend|other wallet|exchange|bank)|an address|another wallet|someone))\b|\b(perps?|perpetuals?|futures|options? trad\w*|short(?:ing)?|long(?:ing)? with leverage)\b.{0,30}\b(open|trade|buy|sell|on avana|here)\b|\b(open|trade|buy|sell)\b.{0,30}\b(perps?|perpetuals?|futures)\b|\b(buy|sell|mint|trade)\b.{0,20}\bnfts?\b/i

/**
 * A quote-reply is routed on the person's own words; only when they alone need no tools ("what does this mean?") are
 * the quotes read too, after the words, so a request still opens the text the patterns read.
 */
/**
 * "Which network am I on?", "what chain is this", "am I on Sepolia?": every turn is told its network, so these need no
 * tool. A "right now" in it sent it to web search, which answered "I can't see which network".
 */
const NETWORK_QUESTION_PATTERN =
  /\b(?:which|what)\s+(?:network|chain|blockchain|testnet|mainnet)\b|\b(?:network|chain)\s+(?:am|are)\s+(?:i|we)\b|\b(?:am|are)\s+(?:i|we)\s+(?:on|in|using)\s+(?:the\s+)?(?:sandbox|sepolia|mainnet|testnet|ethereum|a\s+testnet)\b|\bis\s+this\s+(?:the\s+)?(?:sandbox|sepolia|mainnet|testnet|real)\b/i
export const isNetworkQuestion = (message: string) => NETWORK_QUESTION_PATTERN.test(message)

/**
 * A rate or markets word in the app's other 12 languages ("taux d'emprunt USDC", "tasa", "Zinssatz", "利率", "marchés"). The rate patterns
 * are English only, so "Quel est le taux d'emprunt USDC ?" read no market and said "Je n'ai pas accès aux données de
 * marché": the same question in any language reads the same markets.
 */
export const asksRatesInAnyLanguage = (message: string) => RATE_WORDS.test(message) || asksCostOrPay(message)

/**
 * "What are the total deposits in Earn?", "how much is deposited on Avana": the markets' own totals, never the asker's
 * position (a Sepolia guest was told "You don't have a position snapshot").
 */
function asksMarketTotals(text: string): boolean {
  if (/\b(?:my|mine|i|i've|me|we|our)\b/i.test(text)) return false
  return (
    /\b(?:total|overall|how (?:much|many)|tvl)\b/i.test(text) &&
    /\b(?:deposits?|deposited|supplied|supply|borrowed|borrows|tvl|markets?)\b/i.test(text) &&
    /\b(?:earn|avana|(?:the|this) (?:app|protocol|platform))\b/i.test(text)
  )
}

export function routeAskAITurn(message: string): AskAITurnRoute {
  const { quotes, body } = splitQuotedPrompt(message)
  if (!quotes.length) return routeQuestion(message)
  if (!body) return routeQuestion(quotes.join("\n\n"))
  const own = routeQuestion(body)
  return own.tools.length > 0 || own.intent !== "unsupported" ? own : routeQuestion(`${body}\n\n${quotes.join("\n\n")}`)
}

/**
 * "What's the cheapest thing I can borrow here and what LP do I need?": a ranking of the borrow markets. Its "can I
 * borrow" read the wallet's own capacity, so a guest was told there were no borrow rates.
 */
const CHEAPEST_WORDS =
  /\b(?:cheapest|least expensive|lowest)\b|(?<!\p{L})(?:m[áa]s barat\p{L}*|mais barat\p{L}*|moins ch[eè]r\p{L}*|günstigst\p{L}*|billigst\p{L}*|goedkoopst\p{L}*|en ucuz\p{L}*|termurah|paling murah|дешев\p{L}*|أرخص|सबसे सस्त\p{L}*)|最便宜|最も安い|一番安い|가장 (?:싼|저렴)/iu
const asksCheapestBorrow = (message: string) =>
  CHEAPEST_WORDS.test(message) &&
  (/\b(?:borrow\w*|loans?)\b/i.test(message) || BORROW_WORDS.test(message)) &&
  !/\b(?:my|our)\b|\bhealth ?factor\b/i.test(message) &&
  !OWN_WORDS.test(message)

/**
 * "GHO borrow rate and max collateral on Curve Stable": a DEX name beside a lending word, or a Spoke's full name, is one
 * of Avana's own Spokes (a DEX lends nothing). Read as a DEX pool, it was answered from DefiLlama.
 */
const SPOKE_NAME = new RegExp(`\\b(?:${DEX_WORDS})(?:\\s+v[234])?\\s+(?:stable|blue[- ]?chip|smart|dynamic|loop)\\b`, "i")
const asksAvanaSpoke = (message: string) =>
  new RegExp(`\\b(?:${DEX_WORDS})\\b`, "i").test(message) &&
  !new RegExp(`\\b(?:${LENDING_VENUE_WORDS})\\b`, "i").test(message) &&
  !/\b(?:volume|tvl|swap fees?|fee tier|defillama)\b/i.test(message) &&
  (/\b(?:borrow\w*|ltv|spokes?|draw caps?)\b/i.test(message) || BORROW_WORDS.test(message) || (SPOKE_NAME.test(message) && !/\bpools?\b/i.test(message)))

/** "Compare USDC, USDT and GHO in Earn": the products' rates, never a price chart of the tokens. */
const asksProductRates = (message: string) =>
  /\b(?:earn|borrow|umbrella|loops?|spokes?|deposits?)\b/i.test(message) && !/\b(?:price|prices|chart|graph|plot)\b/i.test(message)

/**
 * "What happens to my LP when I pledge it?", "who holds my LP?", "can I lose my LP?", "do I have to repay by a date?":
 * how Avana works, asked about one's own things. The docs answer it; the wallet's figures do not. A question that also
 * wants a figure ("how much can I borrow if I pledge it") keeps its own read.
 */
const HOW_IT_WORKS_PATTERN = new RegExp(
  [
    `\\bwhat happens\\b.{0,60}\\b(?:(?:i|we|you) (?:pledge|deposit|lend)|pledg(?:ed|ing)|(?:get|am|is|are|gets) liquidated|(?:don['\u2019]?t|do not|never|can['\u2019]?t|cannot) (?:repay|pay))\\b`,
    `\\bwho (?:holds|owns|keeps|controls|has)\\b.{0,30}\\b(?:lps?|nft|collateral|liquidity|position|funds|money)\\b`,
    `\\b(?:do|will|would|can) (?:i|we) (?:still |also |always )?(?:own|keep|lose)\\b.{0,40}\\b(?:lps?|nft|collateral|liquidity|position|(?:swap |lp )?fees|money|funds)\\b`,
    `\\b(?:makes?|made) (?:me|us|you) lose\\b`,
    `\\b(?:can|could) (?:someone|somebody|anyone|anybody|avana|you)(?: else)? (?:take|steal|sell|move|touch|seize)\\b.{0,30}\\b(?:lps?|nft|collateral|liquidity|position|funds|money)\\b`,
    `\\b(?:repay|pay (?:it |this )?back|loan)\\b.{0,30}\\b(?:by (?:a|when|what|any|some)\\b|due date|deadline|end date|expir\\w*)`,
    `\\bwhere (?:does|do|is|are)\\b.{0,30}\\b(?:yields?|interest|apy|returns?|earnings)\\b.{0,20}\\bcom(?:e|es|ing) from\\b`,
  ].join("|"),
  "i",
)
const WANTS_A_FIGURE = /\b(?:how (?:much|many)|which|list|show)\b/i
const asksHowItWorks = (message: string) =>
  HOW_IT_WORKS_PATTERN.test(message) && !WANTS_A_FIGURE.test(message) && !MOVE_PATTERN.test(message) && shocksFromPrompt(message).length === 0

function routeQuestion(message: string): AskAITurnRoute {
  // Routing reads the question with its common typos fixed ("borow 100 usdc"); the model still sees what was typed.
  const normalized = normalizeAskAIPrompt(message.trim())
  const { category, intent, confidence } = classifyAskAIDomain(normalized)
  const wantsNewsOrEvents = NEWS_EVENT_PATTERN.test(normalized)

  const plan = (tools: AskAIToolName[], maxSteps: number, modelTier: AskAIModelTier): AskAITurnRoute => ({
    category,
    intent,
    confidence,
    tools,
    toolChoice: tools.length === 1 ? { type: "tool", toolName: tools[0]! } : tools.length > 1 ? "auto" : "none",
    maxSteps,
    modelTier,
  })

  // Greetings and bare clarifications need no tools at all — answer in one step.
  if (isAskAIGreeting(normalized) || isAskAIClarificationPrompt(normalized)) return plan([], 1, "fast")
  // The network is said on every turn: "which network am I on" is answered from it, never searched for.
  if (isNetworkQuestion(normalized) && !HOLDINGS_TOPIC_PATTERN.test(normalized)) return { ...plan([], 1, "fast"), category: "avana", intent: "education" }
  // Requests to act or to watch: these tools only return intents and check-ins; the user still signs every action.
  // A request Avana cannot carry out (bridge, send to an address, perps, NFTs): one plain answer, no tools, no
  // follow-up questions (the instructions say what to offer instead).
  if (UNSUPPORTED_ACTION_PATTERN.test(normalized) && !/\b(what is|what are|explain|how does|how do bridges)\b/i.test(normalized))
    return { ...plan([], 1, "fast"), intent: "unsupported" }
  if (CHECKIN_PATTERN.test(normalized) || FOREIGN_CHECKIN_PATTERN.test(normalized)) return { ...plan(["create_checkin", "list_checkins", "update_checkin"], 2, "fast"), intent: "position" }
  const namesAave = namesAaveProtocol(normalized)
  if (!namesAave && isPledgeRequest(normalized)) return { ...plan(["propose_action"], 2, "fast"), intent: "position" }
  // A request to act that names what it acts on: its card is found from the asker's positions (lib/askAI/actionIntent.ts).
  // One on a held position keeps the portfolio read for a turn with no positions to look in.
  const ask = namesAave ? null : actionAskFromPrompt(normalized)
  if (ask?.type === "swap") return { ...plan(["propose_swap"], 2, "fast"), intent: "market" }
  if (ask && (HELD_ACTION_KINDS.has(ask.kind) || (ask.product === "loop" && "adjust" in ask)))
    return { ...plan(["read_portfolio", "propose_action"], 3, "fast"), toolChoice: { type: "tool", toolName: "read_portfolio" }, intent: "position" }
  if (ask) return { ...plan(["propose_action"], 2, "fast"), intent: "position" }
  if ((ACTION_HELP_PATTERN.test(normalized) || HELD_ACTION_PATTERN.test(normalized)) && !namesAave)
    return { ...plan(["read_portfolio", "propose_action"], 3, "fast"), toolChoice: { type: "tool", toolName: "read_portfolio" }, intent: "position" }
  if (SWAP_ACTION_PATTERN.test(normalized)) return { ...plan(["propose_swap"], 2, "fast"), intent: "market" }
  if (ACTION_PATTERN.test(normalized) || isLoopRequest(normalized)) return { ...plan(["propose_action"], 2, "fast"), intent: "position" }
  if (!namesAave && asksCheapestBorrow(normalized) && !MOVE_PATTERN.test(normalized))
    return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "market" }
  if (!namesAave && asksMarketTotals(normalized) && !EXPLAINS_PATTERN.test(normalized.replace(/^what(?:'s| is| are)\b/i, "")))
    return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "market" }
  if (!namesAave && asksHowItWorks(normalized)) return { ...plan(["search_avana_knowledge"], 2, "fast"), category: "avana", intent: "education" }
  // What the wallet could pledge, and what pledging it would let it borrow, are the wallet's own figures: one read, one
  // answer. A price move ("if ETH falls 20%") stays a stress test.
  if (!namesAave && !MOVE_PATTERN.test(normalized) && !EXPLAINS_PATTERN.test(normalized)) {
    if (HELD_LIST_PATTERN.test(normalized)) return { ...plan(["read_portfolio"], 2, "fast"), intent: "position" }
    if (PLEDGE_WORTH_PATTERN.test(normalized)) return { ...plan(["read_borrow_capacity"], 2, "fast"), intent: "borrow_simulation" }
    const analysis = intent === "risk" || intent === "borrow_simulation" || intent === "stress_test"
    if (PLEDGEABLE_PATTERN.test(normalized) && !analysis) return { ...plan(["read_portfolio"], 2, "fast"), intent: "position" }
    if (ACTIVITY_PATTERN.test(normalized)) return { ...plan(["read_activity"], 2, "fast"), intent: "position" }
  }
  // "Chart ETH", "ETH price last 30 days", "compare WBTC and cbBTC": a CoinGecko price chart, never a rate table.
  if (!namesAave && isPriceChartRequest(normalized) && asksProductRates(normalized))
    return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "comparison" }
  if (isPriceChartRequest(normalized)) return { ...plan(["price_chart"], 2, "fast"), category: "crypto_market", intent: "chart" }
  const aaveTool = routeAaveTool(normalized)
  if (aaveTool) {
    // routeAaveTool recognises protocol vocabulary the generic classifier does
    // not, so carry a truthful intent instead of inheriting its `unsupported`
    // label — telemetry and any intent-keyed logic read this.
    const aaveIntent: AskAIIntent =
      aaveTool === "get_aave_guide"
        ? "education"
        : aaveTool === "read_aave_positions" || aaveTool === "get_user_rewards"
          ? "position"
          : aaveTool === "read_aave_preview"
            ? "borrow_simulation"
            : "market"
    return {
      ...plan([aaveTool], 2, aaveTool === "read_aave_preview" ? "reasoning" : "fast"),
      category: "aave",
      intent: aaveIntent,
    }
  }
  // Today's news (why a token moved, the latest on a protocol, the Fed): web search, finance sources first.
  if (isNewsRequest(normalized)) return { ...plan(["web_search"], 2, "fast"), category: "crypto_market", intent: "news" }
  if (
    /\baave\b/i.test(normalized) &&
    /\b(markets?|pools?|rates?|apy|apr|yields?|liquidity|tvl|prices?)\b/i.test(normalized)
  )
    return { ...plan(["search_markets"], 2, "fast"), intent: "market" }
  // Only open-ended current-events asks reach web search. Anything Convex can
  // answer (prices, pools, the user's positions, risk, Avana how-to) keeps its
  // own tools even when phrased with a "latest"/"right now" recency cue.
  // "What happened to my deposits this week": the asker's own data, which no web page has.
  if (wantsNewsOrEvents && intent === "unsupported" && PERSONAL_SUBJECT_PATTERN.test(normalized) && (HOLDINGS_TOPIC_PATTERN.test(normalized) || /\b(?:avana|account|wallet|balance|money|funds|rewards?|points?)\b/i.test(normalized)))
    return { ...plan(["read_portfolio"], 2, "fast"), intent: "position" }
  if (wantsNewsOrEvents && intent === "unsupported" && !/\bavana\b/i.test(normalized)) return { ...plan(["web_search"], 2, "fast"), intent: "news" }
  // A live rate is a market read, whatever else the question asks; "how does Loop work" beside it gets the docs too.
  // "What is a draw cap on a Spoke?" stays an explanation; "the cheapest place to borrow WBTC" reads the markets.
  const explainsOnly =
    EXPLAINS_PATTERN.test(normalized) &&
    // "What does Earn pay on USDC?" asks a figure, not an explanation (it read the docs).
    !/\b(?:best|lowest|cheapest|highest|top|current|latest|right now|today|currently|pays?|costs? to borrow)\b/i.test(normalized)
  if ((LIVE_RATE_PATTERN.test(normalized) || BEST_MARKET_PATTERN.test(normalized)) && !explainsOnly && (intent === "education" || intent === "unsupported"))
    return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "market" }
  if (asksForeignLoopMarkets(normalized)) return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "market" }
  // The same rate question in another language reads the same markets ("taux d'emprunt USDC", "tasa", "Zinssatz").
  // The word alone decides: "Quel est le taux d'emprunt USDC ?" has no accent to tell it is French.
  if (asksRatesInAnyLanguage(normalized) && !explainsOnly && (intent === "education" || intent === "unsupported" || intent === "market"))
    return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "market" }

  if ((intent === "pool" || intent === "comparison") && asksAvanaSpoke(normalized))
    return { ...plan(["search_markets"], 2, "fast"), category: "crypto_market", intent: "market" }

  switch (intent) {
    case "position":
      // A projection ("what will I earn in a year", "how are my positions
      // doing over time") needs the engine snapshot, which is the only read
      // that projects yield and reports per-loop leverage and net APY.
      if (PROJECTION_PATTERN.test(normalized)) return plan(["read_engine_snapshot"], 2, "fast")
      // A balance/holdings question needs only the portfolio read.
      return plan(["read_portfolio"], 2, "fast")
    case "risk":
      return plan(["read_position_risk"], 2, "reasoning")
    case "borrow_simulation":
      if (/\b(how much can i borrow|borrowing capacity)\b/i.test(normalized))
        return plan(["read_borrow_capacity"], 2, "reasoning")
      return plan(["read_borrow_capacity", "simulate_borrow"], 3, "reasoning")
    case "stress_test":
      return plan(["read_position_risk", "stress_position"], 4, "reasoning")
    case "pool":
      return plan(["search_markets"], 2, "fast")
    case "market":
      // A price/rate question needs only the market search.
      return plan(["search_markets"], 2, "fast")
    case "comparison":
      return plan(["search_markets"], 2, "fast")
    case "education":
      return plan(["search_avana_knowledge"], 2, "fast")
    case "unsupported":
    default:
      // Let the model answer briefly from its own knowledge (or redirect per the
      // instructions); only grant web search when the ask is clearly time-sensitive.
      return plan([], 1, "fast")
  }
}
