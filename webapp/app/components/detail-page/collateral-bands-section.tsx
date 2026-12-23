"use client"

import { useState } from "react"
import { formatNumber } from "@/app/lib/currency/format"
import { formatPercent, localizeFigureLabel } from "@/app/lib/format"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { resolveBorrowDetailMetricHelp } from "@/app/lib/borrow-detail/metric-help"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { bandTiers, openingBand, tierBand, type CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { SECTION_COUNT_CLASS, SECTION_TITLE_CLASS, STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

const UNAVAILABLE = "—"

/** Both ends of a range at the same precision, four significant digits ("0.99–1.01", "1,035–8,699"). */
function formatPrice(value: number | null) {
  if (value == null || !Number.isFinite(value) || value <= 0) return null
  return formatNumber(value, { maximumSignificantDigits: 4 })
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

/**
 * The band's liquidation bonus as the page's Protocol Parameters say it ("3.50% – 7.00%") when that range tops at the
 * band's max bonus, else the band's max bonus, 2 decimals (R5#9: "7.0%" here read "3.50%–7.00%" there).
 */
export function bandLiquidationBonus(maxBonus: number, pageRange?: string | null): string {
  const top = pageRange?.match(/(\d+(?:[.,]\d+)?)\s*%\s*$/)?.[1]
  if (pageRange && top != null && Math.abs(Number.parseFloat(top.replace(",", ".")) - maxBonus * 100) < 0.005) return localizeFigureLabel(pageRange)
  return formatPercent(maxBonus * 100)
}

const PILL_CLASS =
  "tap-area-y relative inline-flex h-8 items-center justify-center whitespace-nowrap rounded-full px-3 text-[13px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * The pair's collateral, one section for the Borrow and Loop detail pages, laid out as Umbrella's reserve section
 * (S7-104): the title left, the pools' fee tiers right, a Full range / Custom range switch and the chosen market's
 * eight figures. It opens on the wallet's own LP (`ownSlug`), else on the largest tier. Users never choose a range when
 * they pledge: the contracts route an LP by its own range.
 */
export function CollateralBandsSection({
  bands,
  token0Symbol,
  token1Symbol,
  ownSlug,
  keyStatisticsAddBands = false,
  liquidationBonusRange,
}: {
  bands: readonly CollateralBand[]
  token0Symbol: string
  token1Symbol: string
  /** The market of the wallet's own LP in this pair, pledged or not. */
  ownSlug?: string | null
  /** The page's Key Statistics add every band (Borrow's pool page): the section says its figures are one band's. */
  keyStatisticsAddBands?: boolean
  /** The page's Protocol Parameters liquidation bonus ("3.50% – 7.00%"), shown here when it is this band's. */
  liquidationBonusRange?: string | null
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const priceFor = useCanonicalPriceFor()
  // What the reader picked; until then the section follows the wallet's LP as it loads.
  const [picked, setPicked] = useState<{ tier: string; kind: CollateralBand["kind"] } | null>(null)
  const opening = openingBand(bands, ownSlug)
  if (!opening) return null
  const tiers = bandTiers(bands)
  const band = (picked && tierBand(bands, picked.tier, picked.kind, ownSlug)) ?? opening
  const tier = band.feeTier ?? ""
  const kinds = (["full", "custom"] as const).filter((kind) => tierBand(bands, tier, kind)?.kind === kind)
  const money = (value: number | null) => (value == null ? UNAVAILABLE : compact(value))
  const kindName = (kind: CollateralBand["kind"]) => (kind === "full" ? t("Full range") : t("Custom range"))

  const range = humanBandRange(band.priceLower, band.priceUpper, token0Symbol, token1Symbol)
  // Without the pool's tick, the tokens' oracle prices place the price in or out of the range (token1 per token0).
  const price0 = priceFor(token0Symbol)
  const price1 = priceFor(token1Symbol)
  const spot = price0 !== undefined && price1 !== undefined && price1 > 0 ? price0 / price1 : null
  const isInside =
    band.kind === "full"
      ? true
      : (band.priceInside ??
        (spot != null && band.priceLower != null && band.priceUpper != null
          ? spot >= band.priceLower && spot < band.priceUpper
          : null))
  const inside = isInside == null ? null : isInside ? t("Inside") : t("Outside")
  const unit = range && band.kind === "custom" ? t("{quote} per {base}").replace("{quote}", range.quote).replace("{base}", range.base) : null
  const priceNote = [unit, inside].filter(Boolean).join(" · ")

  const figures: { label: string; value: string; note?: string; noteTone?: string }[] = [
    { label: "Total Pledged", value: money(band.tvlUsd) },
    { label: "Borrowed", value: money(band.capacityUsedUsd) },
    { label: "Available to borrow", value: money(band.capacityRemainingUsd) },
    { label: "Pledged positions", value: band.positions == null ? UNAVAILABLE : String(band.positions) },
    {
      label: "Price range",
      value: band.kind === "full" ? t("Any price") : range ? `${range.lower}–${range.upper}` : UNAVAILABLE,
      note: priceNote || undefined,
      noteTone: isInside === false ? "text-warning" : undefined,
    },
    // Protocol Parameters' precision, 2 decimals (R2#19: "73.5%" here read "76.50%" there).
    { label: "Max LTV", value: formatPercent(band.ltv * 100) },
    { label: "Liquidation threshold", value: formatPercent(band.liquidationThreshold * 100) },
    { label: "Liquidation bonus", value: bandLiquidationBonus(band.liquidationBonus, liquidationBonusRange) },
  ]
  const named = tiers.filter((entry) => entry !== "")

  return (
    <section aria-label={t("Collateral")} data-testid="collateral-bands">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={SECTION_TITLE_CLASS}>
          {token0Symbol} / {token1Symbol} {t("Collateral")}
        </h2>
        {tiers.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t("Fee tier")}>
            {tiers.map((entry) => (
              <button
                key={entry}
                type="button"
                role="radio"
                aria-checked={entry === tier}
                onClick={() => setPicked({ tier: entry, kind: band.kind })}
                className={cn(
                  PILL_CLASS,
                  "border border-border",
                  entry === tier ? "border-brand bg-brand/5 text-foreground ring-2 ring-brand/15" : "text-muted-foreground hover:bg-muted/60",
                )}
              >
                {localizeFigureLabel(entry)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {named.length > 0 ? (
        <p className={SECTION_COUNT_CLASS}>
          {named.length > 1
            ? t("Only these fee tiers can be pledged")
            : t("Only the {tier} fee tier can be pledged").replace("{tier}", localizeFigureLabel(named[0]!))}
        </p>
      ) : null}
      {/* Key Statistics add every band; these figures are the one picked (crvUSD / USDC read $65.8M above $22.4M). */}
      {keyStatisticsAddBands && bands.length > 1 ? (
        <p className={SECTION_COUNT_CLASS}>{t("Figures for this range only. Key statistics add up every range and fee tier.")}</p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        {kinds.length > 1 ? (
          <div
            role="radiogroup"
            aria-label={t("Price range")}
            className="inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5"
          >
            {kinds.map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={kind === band.kind}
                onClick={() => setPicked({ tier, kind })}
                className={cn(
                  PILL_CLASS,
                  "h-7",
                  kind === band.kind ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {kindName(kind)}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[13px] text-foreground">{kindName(band.kind)}</span>
        )}
        <div className="flex items-center gap-3">
          {band.status !== "active" ? (
            <span className="whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
              {band.status === "frozen" ? t("Frozen") : band.status === "paused" ? t("Paused") : t("Inactive")}
            </span>
          ) : null}
          {band.venueHref ? (
            <a
              href={band.venueHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              {t("View pool on venue")} ↗
            </a>
          ) : null}
        </div>
      </div>
      <div
        className="mt-5 grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4 lg:gap-x-8"
        data-testid={`collateral-band-${band.marketId}`}
      >
        {figures.map(({ label, value, note, noteTone }) => {
          const help = resolveBorrowDetailMetricHelp(label)
          return (
            <article key={label} className="min-w-0">
              <span className={cn("block leading-snug", STAT_LABEL_CLASS)}>
                {t(label)}
                {help ? (
                  <span className="ml-1.5 inline-flex align-[-2px]">
                    <ActionMetricHelp text={help} topic={label} />
                  </span>
                ) : null}
              </span>
              <span className={cn("mt-2 block min-w-0 text-[20px] text-foreground", STAT_VALUE_CLASS)}>
                <FitFigure value={value} />
              </span>
              {note ? <span className={cn("mt-1.5 block leading-4", STAT_LABEL_CLASS, noteTone)}>{note}</span> : null}
            </article>
          )
        })}
      </div>
    </section>
  )
}
