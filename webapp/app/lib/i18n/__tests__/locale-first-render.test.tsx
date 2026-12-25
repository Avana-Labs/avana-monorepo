import { useMemo } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { act, cleanup } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CurrencyDisplayBoundary } from "@/app/components/currency-display-boundary"
import { DisplayPreferencesProvider, type LanguageCode } from "@/app/components/display-preferences"
import { formatCompactUsd, formatUsdExact } from "@/app/lib/borrow-market-rows"
import { setActiveCurrency, setActiveLocale } from "@/app/lib/currency/active-rate"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy, formatPercent, formatTokenAmount } from "@/app/lib/format"
import { LANGUAGE_COOKIE } from "@/app/lib/i18n/language-cookie"
import { loadLocale } from "@/app/lib/i18n/locale-loader"
import { useTranslation } from "@/app/lib/i18n/use-translation"

vi.mock("@/app/lib/currency/exchange-rates", () => ({
  applyCachedLiveRates: vi.fn(),
  fetchLiveRates: vi.fn(async () => false),
}))

/** French and Russian group thousands with a no-break space; the assertions read it as a plain one. */
const plain = (text: string | null | undefined) => (text ?? "").replace(/[\u202f\u00a0]/g, " ")

/**
 * The figures a French viewer saw in two formats on one page (app.avana.cc): Earn's hero beside its table rows,
 * Portfolio's net value beside a table total, Umbrella's staked tokens beside their dollars. `row` is memoised once,
 * as a table's rows and a page's model are.
 */
function Figures() {
  const { t } = useTranslation()
  const currency = useCurrency()
  const row = useMemo(() => formatCompactUsd(78_100), [])
  return (
    <div>
      <span data-testid="word">{t("Earn")}</span>
      <span data-testid="earn-hero">{formatCompactUsd(435_300_000)}</span>
      <span data-testid="earn-apy">{formatApy(4.74)}</span>
      <span data-testid="earn-row">{row}</span>
      <span data-testid="earn-row-apy">{formatPercent(0.49)}</span>
      <span data-testid="portfolio-net">{currency.exact(1_061_045.07)}</span>
      <span data-testid="portfolio-total">{formatUsdExact(477_187)}</span>
      <span data-testid="umbrella-tokens">{formatTokenAmount(5_000, "GHO", { display: true })}</span>
      <span data-testid="umbrella-usd">{formatUsdExact(4_996)}</span>
    </div>
  )
}

function Page({ initialLanguage }: { initialLanguage?: LanguageCode }) {
  return (
    <DisplayPreferencesProvider initialLanguage={initialLanguage}>
      <CurrencyDisplayBoundary>
        <Figures />
      </CurrencyDisplayBoundary>
    </DisplayPreferencesProvider>
  )
}

const FRENCH = {
  word: "Rendement",
  "earn-hero": "$435,30M",
  "earn-apy": "4,74%",
  "earn-row": "$78,10K",
  "earn-row-apy": "0,49%",
  "portfolio-net": "$1 061 045,07",
  "portfolio-total": "$477 187,00",
  "umbrella-tokens": "5 000,00 GHO",
  "umbrella-usd": "$4 996,00",
}

function figuresIn(root: ParentNode) {
  return Object.fromEntries(
    [...root.querySelectorAll("[data-testid]")].map((node) => [node.getAttribute("data-testid"), plain(node.textContent)]),
  )
}

function clearLanguageCookie() {
  document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0`
}

beforeEach(() => {
  window.localStorage.clear()
  clearLanguageCookie()
})

afterEach(() => {
  cleanup()
  setActiveLocale("EN")
  setActiveCurrency("USD")
})

describe("the first HTML is in the viewer's language", () => {
  it("hydrates the French HTML as it is: no figure changes format and React reports no mismatch", async () => {
    await loadLocale("FR")
    const html = renderToString(<Page initialLanguage="FR" />)
    const container = document.createElement("div")
    document.body.appendChild(container)
    container.innerHTML = html
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const recovered: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, <Page initialLanguage="FR" />, { onRecoverableError: (error) => recovered.push(error) })
    })
    expect(recovered).toEqual([])
    expect(errors.mock.calls.filter(([message]) => /hydrat|did not match/i.test(String(message)))).toEqual([])
    expect(figuresIn(container)).toEqual(FRENCH)
    errors.mockRestore()
    act(() => root?.unmount())
    container.remove()
  })
})
