// @vitest-environment jsdom
// The browser's re-labelling of figures the server built in English: the language is the browser's (setActiveLocale).
// On the server the page's own language is read from its render (server-locale-per-page.test.tsx).
import { afterEach, describe, expect, it } from "vitest"
import { formatChartAxis, formatChartPointLabel, formatChartValue } from "@/app/components/charts/format"
import { aprRangeLabel, formatLtvPct, type BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { buildHeroFeedFromConvexSeries, localizeChartFeed, localizeHeroFeeds } from "@/app/lib/chart-feeds"
import { setActiveCurrency, setActiveLocale } from "@/app/lib/currency/active-rate"
import { currencyContext, localizeFigureLabel, serverCompactUsd } from "@/app/lib/currency/format"
import { formatDate, formatDisplayDate, formatTokenAmount } from "@/app/lib/format"
import { formatTokenQuantity } from "@/app/lib/lend-system/read-model"
import { parseBalanceNumber } from "@/app/components/action-page/field-quick-chips"

afterEach(() => {
  setActiveLocale("EN")
  setActiveCurrency("USD")
})

/** French and Russian group thousands with a no-break space; the assertions read it as a plain one. */
const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, " ")

// Run 9, French: the Earn table's "$78.1K" and "0.49%" (built on the server, in English) beside the hero's "$435,3M".
describe("a label the server built, in the viewer's digits", () => {
  const SERVER_LABELS = ["$78.1K", "0.49%", "29.46M USDC", "5,000 GHO", "$1,061,045.07", "<0.01%", "<$0.01", "-2.10%", "3.00x"]

  it("is left as written for an English viewer", () => {
    for (const label of SERVER_LABELS) expect(localizeFigureLabel(label)).toBe(label)
    expect(serverCompactUsd("$78.1K", currencyContext("USD"))).toBe("$78.1K")
  })

  it("reads in French digits for a French viewer", () => {
    setActiveLocale("FR")
    expect(SERVER_LABELS.map((label) => plain(localizeFigureLabel(label)))).toEqual([
      "$78,1K",
      "0,49%",
      "29,46M USDC",
      "5 000 GHO",
      "$1 061 045,07",
      "<0,01%",
      "<$0,01",
      "-2,10%",
      "3,00x",
    ])
    expect(localizeFigureLabel("1.5–3.2% APY range")).toBe("1,5–3,2% APY range")
    expect(serverCompactUsd("$78.1K", currencyContext("USD"))).toBe("$78,1K")
  })

  it("follows each language's own grouping", () => {
    setActiveLocale("DE")
    expect(localizeFigureLabel("$1,061,045.07")).toBe("$1.061.045,07")
    setActiveLocale("HI")
    expect(localizeFigureLabel("$1,061,045.07")).toBe("$10,61,045.07")
  })

  it("changes only numbers: words, names, addresses and dates stay as written", () => {
    setActiveLocale("FR")
    for (const text of ["Illiquid", "No rewards", "—", "0x1a2b…c3d4", "Dec 16, 2026", "USDC", "2026", "v1.2.3"]) {
      expect(localizeFigureLabel(text)).toBe(text)
    }
  })

  it("leaves a label that is already in the viewer's digits alone", () => {
    setActiveLocale("FR")
    for (const label of ["$78,1K", "0,49%", "29,46M USDC", "5\u202f000 GHO", "$1\u202f061\u202f045,07"]) {
      expect(localizeFigureLabel(label)).toBe(label)
    }
  })

  it("re-denominates in another currency in the viewer's digits", () => {
    setActiveLocale("FR")
    setActiveCurrency("EUR")
    const euros = serverCompactUsd("$312.4M", currencyContext("EUR"))
    expect(euros.startsWith("€")).toBe(true)
    expect(euros).toMatch(/^€\d+,\d{2}M$/)
  })
})

describe("figures that were written in English whatever the language", () => {
  it("token amounts that are only read follow the language; the amount card's balance line stays parseable", () => {
    setActiveLocale("FR")
    expect(plain(formatTokenAmount(5_000, "GHO", { display: true }))).toBe("5 000,00 GHO")
    expect(plain(formatTokenAmount(18_464.53, "USDC", { display: true }))).toBe("18 464,53 USDC")
    expect(formatTokenAmount(0.004932, undefined, { display: true })).toBe("0,004932")
    expect(formatTokenAmount(0.0000001, "WETH", { display: true })).toBe("<0,000001 WETH")
    // The amount card's balance line is in the viewer's digits too, and reads back as the same number (23 Dec).
    expect(plain(formatTokenAmount(5_000, "GHO"))).toBe("5 000,00 GHO")
    expect(parseBalanceNumber(formatTokenAmount(18_464.53, "USDC"))).toBe(18_464.53)
    setActiveLocale("DE")
    expect(formatTokenAmount(1_234.56, "GHO")).toBe("1.234,56 GHO")
    expect(parseBalanceNumber(formatTokenAmount(1_234.56, "GHO"))).toBe(1_234.56)
    setActiveLocale("EN")
    expect(formatTokenAmount(5_000, "GHO", { display: true })).toBe("5,000.00 GHO")
    expect(parseBalanceNumber("5,000.00 GHO")).toBe(5_000)
    expect(formatTokenAmount(0.0000001, "WETH", { display: true })).toBe("<0.000001 WETH")
  })

  it("Earn's token quantities", () => {
    expect(formatTokenQuantity(29_460_000, "USDC")).toBe("29.46M USDC")
    expect(formatTokenQuantity(812.5, "WETH")).toBe("812.50 WETH")
    setActiveLocale("FR")
    expect(formatTokenQuantity(29_460_000, "USDC")).toBe("29,46M USDC")
    expect(formatTokenQuantity(812.5, "WETH")).toBe("812,50 WETH")
  })

  it("Borrow's LTV and rate range", () => {
    const pool = { aprMin: 2.5, aprMax: 4.25 } as BorrowPoolRow
    expect(formatLtvPct(79.5)).toBe("79.5%")
    expect(formatLtvPct(65)).toBe("65%")
    expect(aprRangeLabel(pool)).toBe("2.5–4.3%")
    setActiveLocale("FR")
    expect(formatLtvPct(79.5)).toBe("79,5%")
    expect(formatLtvPct(65)).toBe("65%")
    expect(aprRangeLabel(pool)).toBe("2,5–4,3%")
  })

  it("chart values and axis ticks", () => {
    expect(formatChartValue("usdCompact", 312_400_000)).toBe("$312.40M")
    expect(formatChartValue("usd", 1_061_045.07)).toBe("$1,061,045.07")
    expect(formatChartValue("ratio", 1.6)).toBe("1.60×")
    expect(formatChartAxis("usdCompact", 118_000_000)).toBe("$118.0M")
    expect(formatChartAxis("percent", 4.74)).toBe("4.7%")
    setActiveLocale("FR")
    expect(formatChartValue("usdCompact", 312_400_000)).toBe("$312,40M")
    expect(plain(formatChartValue("usd", 1_061_045.07))).toBe("$1 061 045,07")
    expect(formatChartValue("ratio", 1.6)).toBe("1,60×")
    expect(formatChartAxis("usdCompact", 118_000_000)).toBe("$118,0M")
    expect(formatChartAxis("percent", 4.74)).toBe("4,7%")
    expect(plain(formatChartAxis("usd", 44_200))).toBe("$44 200")
  })
})

// Run 9, French: the chart's month labels stayed "Dec 2026".
describe("dates in the viewer's language", () => {
  const dec5 = Date.UTC(2026, 11, 5)

  it("writes a month and a day as the language does", () => {
    const month = { month: "short", year: "numeric", timeZone: "UTC" } as const
    expect(formatDate(dec5, month)).toBe("Dec 2026")
    setActiveLocale("FR")
    expect(formatDate(dec5, month)).toBe("déc. 2026")
    setActiveLocale("DE")
    expect(formatDate(dec5, month)).toBe("Dez. 2026")
    setActiveLocale("JA")
    expect(formatDate(dec5, month)).toBe("2026年12月")
  })

  it("follows the app's language for the app's own date and a chart point's label", () => {
    expect(formatChartPointLabel("2026-12-05")).toBe("Dec 5")
    setActiveLocale("FR")
    expect(formatChartPointLabel("2026-12-05")).toBe("5 déc.")
    expect(formatDisplayDate(Date.UTC(2026, 11, 16, 12))).toBe("16 déc. 2026")
  })

  it("re-labels a chart feed the server built in English", () => {
    const days = Array.from({ length: 40 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 1) + index * 86_400_000)
      return { t: date.toISOString().slice(0, 10), v: 1_000_000 + index * 1_000 }
    })
    // The server: English, whoever reads.
    const feed = buildHeroFeedFromConvexSeries(days, "usdCompact")!
    expect(feed.rangeData.All.at(0)?.label).toBe("Nov 2026")
    expect(feed.rangeData.All.at(-1)?.label).toBe("Dec 2026")
    expect(feed.rangeData["1W"].at(-1)?.label).toBe("Dec 10")
    expect(feed.headlineValue).toBe("$1.04M")
    // An English viewer gets the same labels, in their own time zone; the figures are left as they came.
    const english = localizeChartFeed(feed)
    expect(english.rangeData["1W"].at(-1)?.label).toBe("Dec 10")
    expect(english.headlineValue).toBe(feed.headlineValue)

    // The browser of a French viewer.
    setActiveLocale("FR")
    const french = localizeChartFeed(feed)
    expect(french.rangeData.All.at(0)?.label).toBe("nov. 2026")
    expect(french.rangeData.All.at(-1)?.label).toBe("déc. 2026")
    expect(french.rangeData["1W"].at(-1)?.label).toBe("10 déc.")
    expect(french.headlineValue).toBe("$1,04M")
    expect(french.headlineDelta).toBe("3,90%")
    expect(french.headlineMeta).toMatch(/^\d{1,2} \S+ \d{4}$/)
    // The series itself is untouched.
    expect(french.rangeData.All.map((point) => point.value)).toEqual(feed.rangeData.All.map((point) => point.value))
    expect(localizeHeroFeeds({ id: "pool", heroFeed: feed }).heroFeed?.rangeData.All.at(-1)?.label).toBe("déc. 2026")
  })
})
