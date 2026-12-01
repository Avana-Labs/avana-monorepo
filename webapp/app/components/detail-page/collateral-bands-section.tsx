"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"

const UNAVAILABLE = "—"

function formatPrice(value: number | null) {
  if (value == null) return null
  const digits = value >= 1000 ? 0 : value >= 1 ? 4 : 6
  return value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: Math.min(2, digits) })
}

const pct = (value: number) => `${(value * 100).toFixed(value * 100 >= 10 ? 0 : 1)}%`

/**
 * The pool's collateral bands, shared by the Borrow and Loop detail pages: each band's range (ticks and price), TVL,
 * LTV, liquidation threshold and bonus, borrowing capacity used and left, whether the price is inside, positions and
 * the pool on its venue. A position lands in the band its range fits.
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
  if (bands.length === 0) return null
  const venueHref = bands.find((band) => band.venueHref)?.venueHref ?? null
  const money = (value: number | null) => (value == null ? UNAVAILABLE : compact(value))
  const priceRange = (band: CollateralBand) => {
    if (band.kind === "full") return t("Any price")
    const lower = formatPrice(band.priceLower)
    const upper = formatPrice(band.priceUpper)
    if (!lower || !upper) return UNAVAILABLE
    return t("{lower}–{upper} {quote} per {base}")
      .replace("{lower}", lower)
      .replace("{upper}", upper)
      .replace("{quote}", token1Symbol)
      .replace("{base}", token0Symbol)
  }
  const inside = (band: CollateralBand) =>
    band.priceInside == null ? UNAVAILABLE : band.priceInside ? t("Inside") : t("Outside")
  const rows = (band: CollateralBand): [string, string][] => [
    [t("Tick range"), `${band.tickLower} → ${band.tickUpper}`],
    [t("Price range"), priceRange(band)],
    [t("Band TVL"), money(band.tvlUsd)],
    [t("Max LTV"), pct(band.ltv)],
    [t("Liquidation threshold"), pct(band.liquidationThreshold)],
    [t("Liquidation bonus"), pct(band.liquidationBonus)],
    [t("Capacity used"), money(band.capacityUsedUsd)],
    [t("Capacity left"), money(band.capacityRemainingUsd)],
    [t("Current price"), inside(band)],
    [t("Pledged positions"), band.positions == null ? UNAVAILABLE : String(band.positions)],
  ]

  return (
    <section aria-label={t("Collateral bands")} className="space-y-4" data-testid="collateral-bands">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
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
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        {t("A position is placed in the band its range fits when it is pledged.")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {bands.map((band) => (
          <div
            key={band.slug}
            className="rounded-radius-lg border border-border/70 p-4"
            data-testid={`collateral-band-${band.marketId}`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[15px] font-medium text-foreground">
                {band.kind === "full" ? t("Full range") : t("Custom band")}
              </span>
              {band.status !== "active" ? (
                <span className="whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                  {band.status === "frozen" ? t("Frozen") : band.status === "paused" ? t("Paused") : t("Inactive")}
                </span>
              ) : null}
            </div>
            <dl className="space-y-1.5 text-[13px]">
              {rows(band).map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right tabular-nums text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  )
}
