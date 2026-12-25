// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { internal } from "../../_generated/api"
import type { ActionCtx } from "../../_generated/server"
import type { AskAiWidget } from "./widgets"

/**
 * Ask AI's price charts: CoinGecko's market_chart history for up to three tokens, cached in `askAIPriceCharts` so a
 * repeated chart reads no provider. CoinGecko's public API needs no key; COINGECKO_PRO_API_KEY (pro-api.coingecko.com)
 * or COINGECKO_API_KEY (a demo key) raise its rate limit. Keys are only ever sent as request headers.
 */

export const PRICE_CHART_RANGES = ["1D", "7D", "30D", "90D", "1Y"] as const
export type PriceChartRange = (typeof PRICE_CHART_RANGES)[number]
export type PriceChartWidget = Extract<AskAiWidget, { type: "price_chart" }>
export type PriceChartPoint = { t: number; v: number }

const RANGE_DAYS: Record<PriceChartRange, number> = { "1D": 1, "7D": 7, "30D": 30, "90D": 90, "1Y": 365 }

/** How long a cached series is served before CoinGecko is read again: short ranges move faster. */
export const PRICE_CHART_TTL_MS: Record<PriceChartRange, number> = {
  "1D": 5 * 60_000,
  "7D": 15 * 60_000,
  "30D": 30 * 60_000,
  "90D": 60 * 60_000,
  "1Y": 6 * 60 * 60_000,
}

export const PRICE_CHART_MAX_SERIES = 3
export const PRICE_CHART_MAX_POINTS = 200

type ChartCoin = { symbol: string; name: string; coingeckoId: string; tradingViewSymbol: string | null }

/**
 * Chartable tokens: CoinGecko ids as webapp/app/lib/detail-page/learn-links.ts lists them (checked against
 * /coins/list), and a TradingView symbol only where a major exchange lists the token against USD or USDT.
 */
const COINS: readonly ChartCoin[] = [
  { symbol: "BTC", name: "Bitcoin", coingeckoId: "bitcoin", tradingViewSymbol: "COINBASE:BTCUSD" },
  { symbol: "ETH", name: "Ethereum", coingeckoId: "ethereum", tradingViewSymbol: "BINANCE:ETHUSDT" },
  { symbol: "WBTC", name: "Wrapped BTC", coingeckoId: "wrapped-bitcoin", tradingViewSymbol: null },
  { symbol: "cbBTC", name: "Coinbase BTC", coingeckoId: "coinbase-wrapped-btc", tradingViewSymbol: null },
  { symbol: "WETH", name: "Wrapped Ether", coingeckoId: "weth", tradingViewSymbol: null },
  { symbol: "wstETH", name: "Wrapped stETH", coingeckoId: "wrapped-steth", tradingViewSymbol: null },
  { symbol: "stETH", name: "Lido Staked Ether", coingeckoId: "staked-ether", tradingViewSymbol: null },
  { symbol: "rETH", name: "Rocket Pool ETH", coingeckoId: "rocket-pool-eth", tradingViewSymbol: null },
  { symbol: "cbETH", name: "Coinbase ETH", coingeckoId: "coinbase-wrapped-staked-eth", tradingViewSymbol: null },
  { symbol: "weETH", name: "Wrapped eETH", coingeckoId: "wrapped-eeth", tradingViewSymbol: null },
  { symbol: "SOL", name: "Solana", coingeckoId: "solana", tradingViewSymbol: "BINANCE:SOLUSDT" },
  { symbol: "BNB", name: "BNB", coingeckoId: "binancecoin", tradingViewSymbol: "BINANCE:BNBUSDT" },
  { symbol: "XRP", name: "XRP", coingeckoId: "ripple", tradingViewSymbol: "BINANCE:XRPUSDT" },
  { symbol: "DOGE", name: "Dogecoin", coingeckoId: "dogecoin", tradingViewSymbol: "BINANCE:DOGEUSDT" },
  { symbol: "AVAX", name: "Avalanche", coingeckoId: "avalanche-2", tradingViewSymbol: "BINANCE:AVAXUSDT" },
  { symbol: "LINK", name: "ChainLink Token", coingeckoId: "chainlink", tradingViewSymbol: "BINANCE:LINKUSDT" },
  { symbol: "UNI", name: "Uniswap", coingeckoId: "uniswap", tradingViewSymbol: "BINANCE:UNIUSDT" },
  { symbol: "AAVE", name: "Aave Token", coingeckoId: "aave", tradingViewSymbol: "BINANCE:AAVEUSDT" },
  { symbol: "CRV", name: "Curve DAO Token", coingeckoId: "curve-dao-token", tradingViewSymbol: "BINANCE:CRVUSDT" },
  { symbol: "LDO", name: "Lido DAO Token", coingeckoId: "lido-dao", tradingViewSymbol: "BINANCE:LDOUSDT" },
  { symbol: "ARB", name: "Arbitrum", coingeckoId: "arbitrum", tradingViewSymbol: "BINANCE:ARBUSDT" },
  { symbol: "OP", name: "Optimism", coingeckoId: "optimism", tradingViewSymbol: "BINANCE:OPUSDT" },
  { symbol: "PEPE", name: "Pepe", coingeckoId: "pepe", tradingViewSymbol: "BINANCE:PEPEUSDT" },
  { symbol: "ENA", name: "Ethena", coingeckoId: "ethena", tradingViewSymbol: "BINANCE:ENAUSDT" },
  { symbol: "PENDLE", name: "Pendle", coingeckoId: "pendle", tradingViewSymbol: "BINANCE:PENDLEUSDT" },
  { symbol: "SUI", name: "Sui", coingeckoId: "sui", tradingViewSymbol: "BINANCE:SUIUSDT" },
  { symbol: "AERO", name: "Aerodrome", coingeckoId: "aerodrome-finance", tradingViewSymbol: "COINBASE:AEROUSD" },
  { symbol: "MKR", name: "Maker", coingeckoId: "maker", tradingViewSymbol: null },
  { symbol: "SKY", name: "Sky", coingeckoId: "sky", tradingViewSymbol: null },
  { symbol: "GHO", name: "GHO", coingeckoId: "gho", tradingViewSymbol: null },
  { symbol: "USDC", name: "USD Coin", coingeckoId: "usd-coin", tradingViewSymbol: null },
  { symbol: "USDT", name: "Tether USD", coingeckoId: "tether", tradingViewSymbol: null },
  { symbol: "DAI", name: "Dai Stablecoin", coingeckoId: "dai", tradingViewSymbol: null },
  { symbol: "USDe", name: "USDe", coingeckoId: "ethena-usde", tradingViewSymbol: null },
  { symbol: "sUSDe", name: "Staked USDe", coingeckoId: "ethena-staked-usde", tradingViewSymbol: null },
  { symbol: "EURC", name: "EURC", coingeckoId: "euro-coin", tradingViewSymbol: null },
  { symbol: "crvUSD", name: "Curve USD", coingeckoId: "crvusd", tradingViewSymbol: null },
  { symbol: "PAXG", name: "Paxos Gold", coingeckoId: "pax-gold", tradingViewSymbol: null },
]

const BY_SYMBOL = new Map(COINS.map((coin) => [coin.symbol.toLowerCase(), coin]))

/** Names people write instead of the ticker, in the app's 13 languages where the name differs. */
const NAME_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["bitcoin", "btc"],
  ["ethereum", "eth"],
  ["ether", "eth"],
  ["solana", "sol"],
  ["chainlink", "link"],
  ["dogecoin", "doge"],
  ["ripple", "xrp"],
  ["avalanche", "avax"],
  ["arbitrum", "arb"],
  ["optimism", "op"],
  ["ethena", "ena"],
  ["aerodrome", "aero"],
  ["tether", "usdt"],
  ["比特币", "btc"],
  ["比特幣", "btc"],
  ["以太坊", "eth"],
  ["以太币", "eth"],
  ["ビットコイン", "btc"],
  ["イーサリアム", "eth"],
  ["비트코인", "btc"],
  ["이더리움", "eth"],
  ["биткоин", "btc"],
  ["биткойн", "btc"],
  ["эфириум", "eth"],
  ["эфир", "eth"],
  ["بيتكوين", "btc"],
  ["إيثريوم", "eth"],
  ["ايثريوم", "eth"],
  ["बिटकॉइन", "btc"],
  ["एथेरियम", "eth"],
]

/** The tokens a question names, in the order written, at most three. Unknown tickers are ignored. */
export function chartSymbolsFromPrompt(prompt: string): string[] {
  const found: Array<{ at: number; symbol: string }> = []
  const text = prompt.toLowerCase()
  for (const match of text.matchAll(/[a-z][a-z0-9]{1,9}/g)) {
    const word = match[0]
    const before = text[match.index! - 1]
    const after = text[match.index! + word.length]
    if ((before && /[a-z0-9]/.test(before)) || (after && /[a-z0-9]/.test(after))) continue
    const coin = BY_SYMBOL.get(word)
    if (coin) found.push({ at: match.index!, symbol: coin.symbol })
    else {
      const named = NAME_WORDS.find(([name]) => name === word)
      if (named) found.push({ at: match.index!, symbol: BY_SYMBOL.get(named[1])!.symbol })
    }
  }
  for (const [name, symbol] of NAME_WORDS) {
    if (/^[a-z]+$/.test(name)) continue
    const at = text.indexOf(name)
    if (at >= 0) found.push({ at, symbol: BY_SYMBOL.get(symbol)!.symbol })
  }
  const ordered = found.sort((a, b) => a.at - b.at).map((entry) => entry.symbol)
  return [...new Set(ordered)].slice(0, PRICE_CHART_MAX_SERIES)
}

export function chartCoin(symbol: string): ChartCoin | undefined {
  return BY_SYMBOL.get(symbol.toLowerCase())
}

/** Whole words in any script: JavaScript's \b only knows ASCII letters, so "неделя" or "días" never matched it. */
// Scripts written without spaces, or with words that take particles (CJK, Korean, Hindi, Arabic), match anywhere.
const words = (spaced: string, loose?: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${spaced})(?![\\p{L}\\p{N}])${loose ? `|${loose}` : ""}`, "iu")

const DAYS = words("(\\d{1,4})\\s*-?\\s*(?:d|days?|días?|dias?|jours?|tage?n?|dagen|gün|hari|дн\\p{L}*|день)", "(\\d{1,4})\\s*(?:日|天|일|दिन|يوم|أيام)")
const MONTHS = words("(\\d{1,2})\\s*-?\\s*(?:months?|mo|meses|mois|monate?n?|maanden|ay|bulan|месяц\\p{L}*)", "(\\d{1,2})\\s*(?:ヶ月|か月|个月|個月|개월|महीन|أشهر|شهر)")
const YEAR = words("1y|12m|years?|yearly|ytd|annual|año|ano|année|jahr|jaar|yıl|tahun|год\\p{L}*", "一年|1年|今年|1년|일년|साल|سنة")
const QUARTER = words("90d|quarter|trimestre|quartal|kwartaal|çeyrek|kuartal|квартал", "三个月|3ヶ月|3개월")
const MONTH = words("30d|month|monthly|mes|mês|mois|monat|maand|bulan|месяц\\p{L}*", "一个月|1ヶ月|한 달|한달|महीन|شهر")
const WEEK = words("7d|week|weekly|semana|semaine|woche|hafta|minggu|недел\\p{L}*", "一周|一週|1週間|일주일|हफ्ते|सप्ताह|أسبوع")
const DAY = words("1d|24h|24 ?hours?|today|intraday|hoy|hoje|aujourd['’]hui|heute|vandaag|bugün|hari ini|сегодня", "今天|今日|오늘|आज|اليوم")

/** The window a question asks for; 30 days when it names none. "Last 14 days" takes the nearest range that covers it. */
export function chartRangeFromPrompt(prompt: string): PriceChartRange {
  const text = prompt.toLowerCase()
  const fromDays = (n: number): PriceChartRange => (n <= 1 ? "1D" : n <= 7 ? "7D" : n <= 30 ? "30D" : n <= 90 ? "90D" : "1Y")
  const days = DAYS.exec(text)
  if (days) return fromDays(Number(days[1] ?? days[2]))
  const months = MONTHS.exec(text)
  if (months) return fromDays(Number(months[1] ?? months[2]) * 30)
  if (YEAR.test(text)) return "1Y"
  if (QUARTER.test(text)) return "90D"
  if (MONTH.test(text)) return "30D"
  if (WEEK.test(text)) return "7D"
  if (DAY.test(text)) return "1D"
  return "30D"
}

/** Words that ask for a price chart, in the app's 13 languages. */
const CHART_WORDS = words(
  "charts?|charting|graphs?|plot|candles?|candlesticks?|sparkline|price (?:history|action|chart|movement|performance)|historical prices?|gráficos?|graficos?|graphiques?|courbe|diagramm|kursverlauf|grafiek|grafi[kğ]\\p{L}*|bagan|график\\p{L}*",
  "رسم بياني|مخطط|चार्ट|ग्राफ|图表|走势|走勢|k线|チャート|グラフ|차트|그래프|시세",
)

/** A time window after a price word: "ETH price last 30 days", "BTC over the past year". */
const PRICE_OVER_TIME = words(
  "(?:price|prices|priced|precio|preço|prix|preis|prijs|fiyat|harga|цена)[^.?!]{0,30}(?:last|past|over|since|during|this|últimos?|derniers?|letzten|afgelopen|son|terakhir|за)\\s[^.?!]{0,20}(?:\\d+|day|days|week|weeks|month|months|year|years|quarter|ytd)|(?:last|past)\\s+(?:\\d+\\s+)?(?:day|days|week|weeks|month|months|year)[^.?!]{0,30}(?:price|prices)",
)

/** Rates, yields and pools have their own charts and tables: those questions are never a price chart. */
const NOT_A_PRICE = /\b(apy|apr|apys|aprs|yields?|rates?|interest|tvl|pools?|liquidity|utili[sz]ation|health factor|portfolio|net value|my)\b/i

/**
 * A past time window with no price word: "Show me ETH over 30 days", "BTC last week", "ETH ytd". "Next 30 days",
 * "today" and "this week" are not one (projections and news).
 */
const PAST_WINDOW = words(
  "(?:over|last|past|for|during)\\s+(?:(?:the|a)\\s+)?(?:(?:last|past)\\s+)?(?:\\d{1,4}\\s*-?\\s*)?(?:days?|weeks?|months?|years?|quarters?)|\\d{1,4}\\s*-?\\s*(?:days?|weeks?|months?|years?)|\\d{1,4}[dwmy]|ytd",
)
/**
 * What a wallet would earn, pay or do over a window is a projection or an action, a move ("if ETH drops 20% in 1 day")
 * is a stress test, and "why did ETH fall last week" is news: none of them is a price chart.
 */
const NOT_A_HISTORY =
  /\b(earn|earns|earning|make|supply|supplying|lend|lending|borrow|borrowing|loop|looping|deposit|stake|staking|cost|costs|pay|pays|fees?|next|will|would|if|why|news|drops?|dropped|falls?|fell|crash(?:es|ed)?|dumps?|dumped|tanks?|depegs?)\b|\d ?%/i

/** "How did ETH move in the last 24 hours?", "is BTC up today?", "ETH 24h change": the token's own recent price. */
const RECENT_WINDOW = /\b(?:today|24 ?h(?:ours?|rs?)?|1d|(?:last|past) day|(?:this|last|past) week|7d)\b/i
const RECENT_MOVE = /\b(?:mov(?:e|ed|es|ing|ement)|chang(?:e|ed|es)|perform(?:ed|ing|ance)?|up|down|doing|did .{1,20} do)\b/i

/** A recent token move asked beside something else ("the GHO borrow rate, and how did ETH move in 24 hours?"). */
export const asksRecentMove = (prompt: string) =>
  RECENT_WINDOW.test(prompt) && RECENT_MOVE.test(prompt) && !/\bmy\b/i.test(prompt) && chartSymbolsFromPrompt(prompt).length > 0

/** "Chart ETH", "ETH price last 30 days", "Show me ETH over 30 days", "compare WBTC and cbBTC": a price chart. */
export function isPriceChartRequest(prompt: string): boolean {
  const symbols = chartSymbolsFromPrompt(prompt)
  if (symbols.length === 0 || NOT_A_PRICE.test(prompt)) return false
  if (CHART_WORDS.test(prompt) || PRICE_OVER_TIME.test(prompt)) return true
  if (PAST_WINDOW.test(prompt) && !NOT_A_HISTORY.test(prompt)) return true
  if (RECENT_WINDOW.test(prompt) && RECENT_MOVE.test(prompt) && !NOT_A_HISTORY.test(prompt)) return true
  // "Compare WBTC and cbBTC", "ETH vs BTC": two tokens set side by side read best as one chart.
  return symbols.length >= 2 && COMPARE_WORDS.test(prompt)
}

const COMPARE_WORDS = words("compare|comparison|versus|vs\\.?|against|compar\\p{L}*|vergleich\\p{L}*|vergelijk\\p{L}*|karşılaştır\\p{L}*|bandingkan|сравн\\p{L}*", "比较|比較|비교|तुलना|قارن")

export function priceChartArgsFromPrompt(prompt: string): { symbols: string[]; range: PriceChartRange } | null {
  const symbols = chartSymbolsFromPrompt(prompt)
  return symbols.length ? { symbols, range: chartRangeFromPrompt(prompt) } : null
}

/** Evenly spaced points that keep the first and last, at most `max`. */
export function downsamplePoints(points: readonly PriceChartPoint[], max = PRICE_CHART_MAX_POINTS): PriceChartPoint[] {
  if (points.length <= max) return [...points]
  return Array.from({ length: max }, (_, i) => points[Math.round((i * (points.length - 1)) / (max - 1))]!)
}

/** CoinGecko's `prices` rows ([ms, usd]) as chart points, oldest first, finite and positive only. */
export function parseMarketChart(body: unknown): PriceChartPoint[] {
  const rows = body && typeof body === "object" ? (body as { prices?: unknown }).prices : undefined
  if (!Array.isArray(rows)) return []
  const points = rows.flatMap((row) => {
    if (!Array.isArray(row)) return []
    const [t, v] = row as unknown[]
    return typeof t === "number" && typeof v === "number" && Number.isFinite(t) && Number.isFinite(v) && v > 0 ? [{ t, v }] : []
  })
  return points.sort((a, b) => a.t - b.t)
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

export async function fetchCoinGeckoChart(
  coingeckoId: string,
  range: PriceChartRange,
  { fetcher = fetch, env = process.env }: { fetcher?: Fetcher; env?: Record<string, string | undefined> } = {},
): Promise<PriceChartPoint[]> {
  const pro = env.COINGECKO_PRO_API_KEY?.trim()
  const demo = env.COINGECKO_API_KEY?.trim()
  const host = pro ? "https://pro-api.coingecko.com" : "https://api.coingecko.com"
  const headers: Record<string, string> = { accept: "application/json" }
  if (pro) headers["x-cg-pro-api-key"] = pro
  else if (demo) headers["x-cg-demo-api-key"] = demo
  const url = `${host}/api/v3/coins/${encodeURIComponent(coingeckoId)}/market_chart?vs_currency=usd&days=${RANGE_DAYS[range]}`
  const response = await fetcher(url, { headers, redirect: "error", signal: AbortSignal.timeout(8_000) })
  if (!response.ok) throw new Error(`CoinGecko market_chart failed (${response.status})`)
  return downsamplePoints(parseMarketChart(await response.json()))
}

/** DefiLlama's coins chart per range: how many points, how far apart. */
const LLAMA_SPAN: Record<PriceChartRange, { span: number; period: string }> = {
  "1D": { span: 48, period: "30m" },
  "7D": { span: 84, period: "2h" },
  "30D": { span: 120, period: "6h" },
  "90D": { span: 90, period: "1d" },
  "1Y": { span: 365, period: "1d" },
}

/** DefiLlama's `prices` rows ({ timestamp in seconds, price }) as chart points, oldest first. */
export function parseLlamaChart(body: unknown, coingeckoId: string): PriceChartPoint[] {
  const coins = body && typeof body === "object" ? (body as { coins?: Record<string, { prices?: unknown }> }).coins : undefined
  const rows = coins?.[`coingecko:${coingeckoId}`]?.prices
  if (!Array.isArray(rows)) return []
  const points = rows.flatMap((row) => {
    const { timestamp, price } = (row ?? {}) as { timestamp?: unknown; price?: unknown }
    return typeof timestamp === "number" && typeof price === "number" && Number.isFinite(timestamp) && Number.isFinite(price) && price > 0
      ? [{ t: timestamp * 1_000, v: price }]
      : []
  })
  return points.sort((a, b) => a.t - b.t)
}

/**
 * The same history from DefiLlama's coins API (no key; tokenPrices.ts already reads its current prices). CoinGecko's
 * public API refuses many cloud servers, and "Chart ETH, 30 days" answered that the history was not available, so a chart falls back to this when CoinGecko fails.
 */
export async function fetchLlamaChart(
  coingeckoId: string,
  range: PriceChartRange,
  { fetcher = fetch }: { fetcher?: Fetcher } = {},
): Promise<PriceChartPoint[]> {
  const { span, period } = LLAMA_SPAN[range]
  const url = `https://coins.llama.fi/chart/coingecko:${encodeURIComponent(coingeckoId)}?span=${span}&period=${period}`
  const response = await fetcher(url, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(8_000) })
  if (!response.ok) throw new Error(`DefiLlama chart failed (${response.status})`)
  return downsamplePoints(parseLlamaChart(await response.json(), coingeckoId))
}

/** CoinGecko first, DefiLlama when CoinGecko fails or returns too little to draw. */
async function fetchChart(
  coingeckoId: string,
  range: PriceChartRange,
  options: { fetcher?: Fetcher; env?: Record<string, string | undefined> },
): Promise<{ points: PriceChartPoint[]; source: string }> {
  try {
    const points = await fetchCoinGeckoChart(coingeckoId, range, options)
    if (points.length >= 2) return { points, source: "CoinGecko" }
  } catch {
    // Fall through to DefiLlama.
  }
  return { points: await fetchLlamaChart(coingeckoId, range, options), source: "DefiLlama" }
}

export function priceChartCacheKey(coingeckoId: string, range: PriceChartRange) {
  return `${coingeckoId}:${range}`
}

/** What the model reads of a chart: each series' first, last, low, high and move, never the points. */
export function priceChartSummary(widget: PriceChartWidget) {
  return {
    range: widget.range,
    currency: widget.currency,
    asOf: widget.asOf,
    series: widget.series.map((series) => {
      const values = series.points.map((point) => point.v)
      const first = values[0]!
      const last = values.at(-1)!
      return {
        symbol: series.symbol,
        name: series.name,
        firstUsd: first,
        lastUsd: last,
        lowUsd: Math.min(...values),
        highUsd: Math.max(...values),
        changePct: Math.round(((last - first) / first) * 10_000) / 100,
        from: series.points[0]!.t,
        to: series.points.at(-1)!.t,
      }
    }),
  }
}

type ChartCtx = Pick<ActionCtx, "runQuery" | "runMutation">

/**
 * The chart for up to three tokens: cached series younger than the range's TTL, the rest read from CoinGecko (and
 * cached). A token CoinGecko cannot serve is named in `unavailable`; the chart is null when no series could be read.
 */
export async function loadPriceChart(
  ctx: ChartCtx,
  input: { symbols: readonly string[]; range?: PriceChartRange },
  options: { fetcher?: Fetcher; env?: Record<string, string | undefined>; now?: number } = {},
): Promise<{ widget: PriceChartWidget | null; summary: ReturnType<typeof priceChartSummary> | null; unavailable: string[] }> {
  const range = input.range ?? "30D"
  const now = options.now ?? Date.now()
  const coins = [...new Map(input.symbols.flatMap((symbol) => {
    const coin = chartCoin(symbol)
    return coin ? [[coin.coingeckoId, coin] as const] : []
  })).values()].slice(0, PRICE_CHART_MAX_SERIES)
  const unknown = input.symbols.filter((symbol) => !chartCoin(symbol)).map((symbol) => symbol.toUpperCase())
  const keys = coins.map((coin) => priceChartCacheKey(coin.coingeckoId, range))
  const cached = keys.length ? await ctx.runQuery(internal.askAITools.priceChartCache, { keys }) : []
  const fresh = new Map(cached.filter((row) => now - row.fetchedAt < PRICE_CHART_TTL_MS[range]).map((row) => [row.key, row]))
  const unavailable = [...unknown]
  const written: Array<{ key: string; coingeckoId: string; range: PriceChartRange; points: PriceChartPoint[]; fetchedAt: number; source: string }> = []
  const series = await Promise.all(
    coins.map(async (coin) => {
      const key = priceChartCacheKey(coin.coingeckoId, range)
      const hit = fresh.get(key)
      let points = hit?.points
      let fetchedAt = hit?.fetchedAt ?? now
      // The footer names it, so a DefiLlama or stored-close chart never reads "Data: CoinGecko".
      let source = hit?.source ?? "CoinGecko"
      if (!points) {
        try {
          const fetched = await fetchChart(coin.coingeckoId, range, options)
          points = fetched.points
          source = fetched.source
          fetchedAt = now
          if (points.length >= 2) written.push({ key, coingeckoId: coin.coingeckoId, range, points, fetchedAt, source })
        } catch {
          points = undefined
        }
      }
      // A stale cached series still beats no chart when both providers fail or answer with too little to draw.
      if (!points || points.length < 2) {
        const stale = cached.find((row) => row.key === key)
        if (stale && stale.points.length >= 2) {
          points = stale.points
          fetchedAt = stale.fetchedAt
          source = stale.source ?? "CoinGecko"
        }
      }
      // Last, the backend's own daily closes (tokenPrices.snapshotDailyTokenPrices): no provider at all. "Chart ETH,
      // 30 days" answered that the history was not available. A day's single close cannot draw 1D.
      if ((!points || points.length < 2) && range !== "1D") {
        const daily = await ctx.runQuery(internal.askAITools.dailyPriceHistory, {
          symbol: coin.symbol.toLowerCase(),
          since: new Date(now - RANGE_DAYS[range] * 86_400_000).toISOString().slice(0, 10),
        })
        if (daily.length >= 2) {
          points = downsamplePoints(daily.map((row) => ({ t: Date.parse(`${row.day}T00:00:00Z`), v: row.priceUsd })))
          fetchedAt = Math.max(...daily.map((row) => row.updatedAt))
          source = "Avana"
        }
      }
      if (!points || points.length < 2) {
        unavailable.push(coin.symbol)
        return null
      }
      return { fetchedAt, series: { symbol: coin.symbol, name: coin.name, coingeckoId: coin.coingeckoId, tradingViewSymbol: coin.tradingViewSymbol, points, source } }
    }),
  )
  if (written.length) await ctx.runMutation(internal.askAITools.savePriceCharts, { rows: written })
  const read = series.filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  if (!read.length) return { widget: null, summary: null, unavailable }
  const widget: PriceChartWidget = {
    type: "price_chart",
    range,
    currency: "usd",
    series: read.map((entry) => entry.series),
    asOf: Math.min(...read.map((entry) => entry.fetchedAt)),
  }
  return { widget, summary: priceChartSummary(widget), unavailable }
}
