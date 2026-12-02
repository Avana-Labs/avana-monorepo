"use client"

import { ArrowUpRight, Copy } from "@/app/components/icons"
import { NetworkBadge, useNetworkBadgeLabel } from "@/app/components/network-badge"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { HeroContract } from "@/app/lib/detail-page/hero-contract"
import { shortContractAddress } from "@/app/lib/detail-page/contract-address"

const ADDRESS_TEXT = "text-[15px] font-medium leading-none text-foreground/75"

/** The dot between meta items. */
function MetaDot() {
  return <span aria-hidden className="text-foreground/35">·</span>
}

/**
 * The venue a hero line names: the first label given, with a Borrow section's " LPs" suffix dropped
 * ("Balancer Stable LPs" → "Balancer Stable"). Null when none is given.
 */
export function heroVenueLabel(...labels: readonly (string | null | undefined)[]): string | null {
  for (const label of labels) {
    const venue = label?.trim().replace(/\s+LPs$/i, "").trim()
    if (venue) return venue
  }
  return null
}

/**
 * Detail-hero network line: "Uniswap v4 · Ethereum | ⧉ 0x7573...abcd ↗", or the venue with the mode pill
 * ("Uniswap v4 [Sandbox]"). Without a venue it reads "Asset on Ethereum". With `meta`, a market's facts in a row:
 * "Ethereum · Uniswap v4 · 0.30% · ⧉ 0x52e6...71Ca ↗" (the venue joins the facts when they do not name it). The
 * address comes only from services/convex (the release manifest), checksummed; without one the line shows the
 * venue, chain and facts only.
 */
export function HeroContractLine({
  contextLabel,
  venueLabel,
  chainLabel,
  contract,
  meta,
}: {
  /** Untranslated lead-in used when there is no venue, e.g. "Asset on" or "Market on"; left out when `meta` is given. */
  contextLabel?: string
  /** Where the market lives ("Uniswap v4", "Balancer Stable", "Avana Ethereum Hub"); shown in place of the lead-in. */
  venueLabel?: string | null
  /** A market's facts after the chain, e.g. ["Uniswap v4", "0.30%"]; the address is shortened at both ends. */
  meta?: readonly string[]
  /** Chain name shown after the lead-in, e.g. "Ethereum". */
  chainLabel: string
  /** The real contract, or null when services/convex has none. */
  contract: HeroContract | null | undefined
}) {
  const { t } = useTranslation()
  const badgeLabel = useNetworkBadgeLabel()
  const venue = venueLabel?.trim() || null
  // With facts, the venue is one of them (first, unless the facts already name it).
  const facts = meta
    ? [...(venue && !meta.includes(venue) ? [venue] : []), ...meta.filter(Boolean)]
    : null

  return (
    <div
      className={`mt-0 flex flex-wrap items-center gap-y-1 text-[15px] font-medium text-foreground/75 ${meta ? "gap-x-2" : "gap-x-3"}`}
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        {facts ? null : venue ? (
          <span className="truncate leading-none text-foreground" data-testid="hero-venue">
            {venue}
          </span>
        ) : contextLabel ? (
          <span className="leading-none">{t(contextLabel)}</span>
        ) : null}
        {badgeLabel ? (
          <NetworkBadge label={badgeLabel} />
        ) : venue && !facts ? (
          <span className="leading-none">· {t(chainLabel)}</span>
        ) : (
          <span className="leading-none text-foreground">{t(chainLabel)}</span>
        )}
      </span>
      {facts?.map((item) => (
        <span key={item} className="inline-flex items-center gap-2">
          <MetaDot />
          <span className="leading-none">{item}</span>
        </span>
      ))}
      {contract ? (
        <>
          {facts ? (
            <MetaDot />
          ) : (
            /* The divider only separates the two halves on one line; a wrapped line on a phone drops it. */
            <span aria-hidden className="hidden h-5 w-px bg-border sm:block" />
          )}
          <span className="inline-flex min-h-8 items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(contract.address)
              }}
              className={`inline-flex items-center gap-1.5 rounded-full ${ADDRESS_TEXT} transition-colors hover:text-foreground`}
              aria-label={`${t("Copy")} ${contract.address}`}
              title={contract.address}
            >
              <Copy className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              {/* The same short form as the About chips: "0x7573...abcd", or "7xKX…9fQa" for a Solana address. */}
              <span className="font-data">{shortContractAddress(contract.address)}</span>
            </button>
            {contract.explorerHref ? (
              <a
                href={contract.explorerHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("View on explorer")}
                className="inline-flex size-5 items-center justify-center rounded-full text-foreground/75 transition-colors hover:text-foreground"
              >
                <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </a>
            ) : (
              <ArrowUpRight className="h-4 w-4 text-foreground/45" strokeWidth={1.75} aria-hidden="true" />
            )}
          </span>
        </>
      ) : null}
    </div>
  )
}
