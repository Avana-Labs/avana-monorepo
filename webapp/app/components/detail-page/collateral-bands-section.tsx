"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

const UNAVAILABLE = "—"

/** Both ends of a range at the same precision, four significant digits ("0.99–1.01", "1,035–8,699"). */
function formatPrice(value: number | null) {
  if (value == null || !Number.isFinite(value) || value <= 0) return null
  return value.toLocaleString("en-US", { maximumSignificantDigits: 4 })
}

/**
 * A band's price range the way people quote it: in the cheaper token per unit of the dearer one. Band prices are
 * token1 per token0; a range below 1 on both ends ("0.000004–0.000031 WBTC per USDC") is turned around
 * ("32,260–250,000 USDC per WBTC").
 */
export function humanBandRange(
  priceLower: number | null,
  priceUpper: number | null,
  token0Symbol: string,
  token1Symbol: string,
): { lower: string; upper: string; quote: string; base: string } | null {
  if (priceLower == null || priceUpper == null || !(priceLower > 0) || !(priceUpper > 0)) return null
  const flip = priceUpper < 1
  const [low, high] = flip ? [1 / priceUpper, 1 / priceLower] : [priceLower, priceUpper]
  const lower = formatPrice(low)
  const upper = formatPrice(high)
  if (!lower || !upper) return null
  return flip
    ? { lower, upper, quote: token0Symbol, base: token1Symbol }
    : { lower, upper, quote: token1Symbol, base: token0Symbol }
}

const pct = (value: number) => `${(value * 100).toFixed(value * 100 >= 10 ? 0 : 1)}%`

/**
 * The pool's collateral bands, shared by the Borrow and Loop detail pages: each band's price range, TVL, LTV, liquidation threshold and bonus, borrowing capacity used and left, whether the price is
 * inside, positions and the pool on its venue. A position lands in the band its range fits.
 */
export function CollateralBandsSection({
  bands,
  token0Symbol,
  token1Symbol,
}: {
  bands: readonly CollateralBand[]
  token0Symbol: string
  token1Symbol: string
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const priceFor = useCanonicalPriceFor()
  if (bands.length === 0) return null
  const venueHref = bands.find((band) => band.venueHref)?.venueHref ?? null
  // A pair listed as a pool per fee tier names each band's tier ("0.05% · Full range").
  const severalTiers = new Set(bands.map((band) => band.feeTier ?? "")).size > 1
  const bandName = (band: CollateralBand) => {
    const name = band.kind === "full" ? t("Full range") : t("Custom band")
    return severalTiers && band.feeTier ? `${band.feeTier} · ${name}` : name
  }
  const money = (value: number | null) => (value == null ? UNAVAILABLE : compact(value))
  const priceRange = (band: CollateralBand) => {
    if (band.kind === "full") return t("Any price")
    const range = humanBandRange(band.priceLower, band.priceUpper, token0Symbol, token1Symbol)
    if (!range) return UNAVAILABLE
    return t("{lower}–{upper} {quote} per {base}")
      .replace("{lower}", range.lower)
      .replace("{upper}", range.upper)
      .replace("{quote}", range.quote)
      .replace("{base}", range.base)
  }
  // Without the pool's tick, the tokens' oracle prices place the price in or out of the band (token1 per token0).
  const price0 = priceFor(token0Symbol)
  const price1 = priceFor(token1Symbol)
  const spot = price0 !== undefined && price1 !== undefined && price1 > 0 ? price0 / price1 : null
  const inside = (band: CollateralBand) => {
    const isInside =
      band.priceInside ??
      (spot != null && band.priceLower != null && band.priceUpper != null
        ? spot >= band.priceLower && spot < band.priceUpper
        : null)
    return isInside == null ? UNAVAILABLE : isInside ? t("Inside") : t("Outside")
  }
  // The range reads in prices only; the contract's raw ticks are not shown.
  const rows = (band: CollateralBand): [string, string, string?][] => [
    [t("Price range"), priceRange(band)],
    [t("Total Pledged"), money(band.tvlUsd)],
    [t("Max LTV"), pct(band.ltv)],
    [t("Liquidation threshold"), pct(band.liquidationThreshold)],
    [t("Liquidation bonus"), pct(band.liquidationBonus)],
    // The band's debt and its borrow room (TVL × max LTV − debt). "Capacity" names one figure only: pledged
    // collateral over the deposit capacity (Key Statistics).
    [t("Borrowed"), money(band.capacityUsedUsd)],
    [t("Available to borrow"), money(band.capacityRemainingUsd)],
    [t("Current price"), inside(band)],
    [t("Pledged positions"), band.positions == null ? UNAVAILABLE : String(band.positions)],
  ]

  return (
    <section aria-label={t("Collateral bands")} className="space-y-4" data-testid="collateral-bands">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={SECTION_TITLE_CLASS}>
          {t("Collateral bands")}
        </h2>
        {venueHref ? (
          <a
            href={venueHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {t("View pool on venue")} ↗
          </a>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {bands.map((band) => (
          <div
            key={band.slug}
            className="rounded-radius-lg border border-border/70 p-4"
            data-testid={`collateral-band-${band.marketId}`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[15px] font-medium text-foreground">{bandName(band)}</span>
              {band.status !== "active" ? (
                <span className="whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                  {band.status === "frozen" ? t("Frozen") : band.status === "paused" ? t("Paused") : t("Inactive")}
                </span>
              ) : null}
            </div>
            <dl className="space-y-1.5 text-[13px]">
              {rows(band).map(([label, value, title]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="min-w-0 truncate text-muted-foreground">{label}</dt>
                  {/* D7: a figure stays on one line. */}
                  <dd className="shrink-0 whitespace-nowrap text-right tabular-nums text-foreground" title={title}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  )
}
