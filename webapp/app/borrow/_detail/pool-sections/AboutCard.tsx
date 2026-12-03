"use client"

import * as React from "react"
import { ArrowUpRight, Check, Copy } from "@/app/components/icons"
import type { AboutCard as AboutCardData } from "@/app/lib/borrow-detail"
import {
  isBase58Address,
  isEvmAddress,
  shortContractAddress,
} from "@/app/lib/detail-page/contract-address"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { SectionCardCopy } from "../ui"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { aboutTemplateText, type AboutTemplate } from "@/app/lib/detail-page/about-description"

/** The token's own links, shown as chips only when its metadata has them. */
export type AboutTokenLinks = { websiteUrl?: string | null; xUrl?: string | null }

type Props = {
  about: AboutCardData
  title?: string
  /** Kept for callers; the title has one size since the section titles share SECTION_TITLE_CLASS. */
  compact?: boolean
  plain?: boolean
  links?: AboutTokenLinks
  /** The market type's About template, filled from the page's config; replaces the listing's own text when given. */
  template?: AboutTemplate
}

/** Collapsed description length before a "read more" toggle appears. */
const DESCRIPTION_CLAMP = 280

function translateAboutDescription(description: string, t: (key: string) => string) {
  const lendMatch = description.match(
    /^(.*?) \((.*?)\) is a single-asset supply market on Avana\. Suppliers earn the supply APY( plus active rewards)? from borrower interest, net of the reserve factor\. Yield tracks utilization, so the page focuses on the live supply rate, the supply\/utilization mix, and the latest risk posture for this (stablecoin|tier-[a-z]+) market\.$/,
  )
  if (lendMatch) {
    const [, name, symbol, rewardsClause = "", marketType] = lendMatch
    return t(
      "{name} ({symbol}) is a single-asset supply market on Avana. Suppliers earn the supply APY{rewardsClause} from borrower interest, net of the reserve factor. Yield tracks utilization, so the page focuses on the live supply rate, the supply/utilization mix, and the latest risk posture for this {marketType} market.",
    )
      .replace("{name}", name)
      .replace("{symbol}", symbol)
      .replace("{rewardsClause}", rewardsClause)
      .replace("{marketType}", marketType)
  }

  // The Earn page's own text when the listing has none (lend-detail/detail-base.ts).
  const lendBaseMatch = description.match(
    /^(.*?) \((.*?)\) is a supply market on Avana\. Suppliers earn interest paid by borrowers, and the rate follows how much of the asset is borrowed\.$/,
  )
  if (lendBaseMatch) {
    const [, name, symbol] = lendBaseMatch
    return t(
      "{name} ({symbol}) is a supply market on Avana. Suppliers earn interest paid by borrowers, and the rate follows how much of the asset is borrowed.",
    )
      .replace("{name}", name)
      .replace("{symbol}", symbol)
  }

  const borrowMatch = description.match(
    /^(.*?) \((.*?)\) is a Hub asset you can borrow on Avana against approved LP collateral\. The borrow rate follows the asset's utilization plus each collateral's risk premium, and you can repay anytime\.$/,
  )
  if (borrowMatch) {
    const [, name, symbol] = borrowMatch
    return t(
      "{name} ({symbol}) is a Hub asset you can borrow on Avana against approved LP collateral. The borrow rate follows the asset's utilization plus each collateral's risk premium, and you can repay anytime.",
    )
      .replace("{name}", name)
      .replace("{symbol}", symbol)
  }

  // LP collateral pools: the listing's generic copy ("… is treated as LP collateral inside the …", or the indexer's
  // "Full range … liquidity on … can be pledged …") reads as one plain description of what the user can do.
  const poolMatch =
    description.match(/^(.+?) on (.+?) is treated as LP collateral inside the .+?\. The pool's depth, fee tier, and pair composition/s) ??
    // The page's own text when the listing has none (borrow-detail/detail-base.ts).
    description.match(
      /^(.+?) liquidity on (.+?) can be pledged as collateral on Avana\. You borrow Hub assets against your position up to the market's max LTV, and the position keeps earning its share of the pool's swap fees\.$/,
    ) ??
    description.match(
      /^(?:Full range|Custom range) (.+?) liquidity on (.+?) can be pledged as collateral in the .+?\. Borrowing capacity depends on the credited value of your position and this market's lending parameters\.$/,
    )
  if (poolMatch) {
    const [, pair, venue] = poolMatch
    return t(
      "{pair} liquidity on {venue} can be pledged as collateral on Avana. You borrow Hub assets against your position up to the market's max LTV, and the position keeps earning its share of the pool's swap fees.",
    )
      .replace("{pair}", pair)
      .replace("{venue}", venue)
  }

  const stockMatch = description.match(
    /^(.+?) is a tokenized-equity LP position posted as collateral inside the .+? spoke on Avana\. It pairs (.+?) with tokenized (.+?) \((.+?)\) exposure/s,
  )
  if (stockMatch) {
    const [, pair, stable, stock, symbol] = stockMatch
    return t(
      "{pair} pairs {stable} with tokenized {stock} ({symbol}) shares, so its value moves with the {stock} share price. You can pledge it as collateral on Avana and borrow Hub assets against it up to the market's max LTV.",
    )
      .replace("{pair}", pair)
      .replace("{stable}", stable)
      .replaceAll("{stock}", stock)
      .replace("{symbol}", symbol)
  }

  return t(description)
}

/**
 * The row's full address: the one services/convex sent (EVM or Solana base58), else the one in its explorer link
 * (`/address/0x…`, or a Solscan `/account/<base58>`).
 */
function hostOf(href: string | null): string {
  if (!href) return ""
  try {
    return new URL(href).hostname
  } catch {
    return ""
  }
}

/** The explorer's own name from its host (Etherscan, Basescan, Solscan), else null for the generic "Explorer". */
/**
 * The chain's icon: from the explorer host, else the network mode, else the generic network mark. Oracle
 * Configuration's address chips use it too (`aboutChipIconSrc`).
 */
function chainIconSrc(explorerHref: string | null, mode: string | null, address?: string | null): string {
  const host = hostOf(explorerHref)
  if (/(^|\.)solscan\.io$/.test(host) || (address && !isEvmAddress(address) && isBase58Address(address))) {
    return "/asset-icons/w64/sol.webp"
  }
  if (/(^|\.)basescan\.org$/.test(host) || mode === "base-sepolia") return "/asset-icons/w64/base.webp"
  if (/(^|\.)etherscan\.io$/.test(host) || mode === "ethereum-sepolia") return "/asset-icons/w64/eth.webp"
  return "/asset-icons/w64/network.webp"
}

/** Chip hover: the explorer arrow slides up-right and the copy icon pops, a small cue that the chip acts. */
const CHIP_ARROW_CLASS = "size-3.5 transition-transform duration-200 group-hover/chip:-translate-y-0.5 group-hover/chip:translate-x-0.5 motion-reduce:transition-none"
const CHIP_COPY_CLASS = "size-3.5 text-muted-foreground transition-transform duration-200 group-hover/chip:scale-110 motion-reduce:transition-none"

const CHIP_CLASS =
  "group/chip inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-background px-2.5 text-[13px] font-medium leading-none text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** The About card shows at most this many link chips. */
/**
 * The link chips' row. A row too narrow for every chip wraps onto further lines, each chip whole with its full short
 * address, never cut at the screen's edge (QA, 3 Dec 2026: at 390px a sideways-scrolling row cut "Vault 0x0E…").
 * `relative` keeps each chip's sr-only status text inside the row.
 */
/** The chip's short name for a contract row: "Vault Contract Address" reads "Vault". */
/** True when the About card has at least one chip to show. */
export { chainIconSrc as aboutChipIconSrc }

/**
 * One address chip: a leading chain icon (the token) or a short name ("Vault"), the short address and a copy icon,
 * then an explorer arrow when the row has an explorer link. Oracle Configuration's addresses use it too.
 */
export function AddressChip({
  address,
  label,
  iconSrc,
  explorerHref,
  help,
  testId,
}: {
  address: string
  label?: string
  iconSrc?: string
  explorerHref?: string | null
  help?: string
  testId: string
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(id)
  }, [copied])
  const short = shortContractAddress(address)
  const copyButton = (
    <button
      type="button"
      className={explorerHref ? "inline-flex h-full items-center gap-2 focus-visible:outline-none" : CHIP_CLASS}
      title={help ? `${t(help)}\n${address}` : address}
      aria-label={`${t("Copy address")}${label ? ` ${label}` : ""} ${address}`}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(address)
          .then(() => setCopied(true))
          .catch(() => {})
      }}
      data-testid={explorerHref ? undefined : testId}
    >
      {iconSrc ? (
        // eslint-disable-next-line @next/next/no-img-element -- tiny local chain icon at a fixed box
        <img src={iconSrc} alt="" aria-hidden="true" width={16} height={16} className="size-4 rounded-full" />
      ) : null}
      {label ? <span className="text-muted-foreground">{label}</span> : null}
      <span className="font-data tabular-nums">{short}</span>
      {copied ? (
        <Check className="size-3.5 text-muted-foreground" aria-hidden />
      ) : (
        <Copy className={CHIP_COPY_CLASS} aria-hidden />
      )}
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </button>
  )
  if (!explorerHref) return copyButton
  return (
    <span className={CHIP_CLASS} data-testid={testId}>
      {copyButton}
      <a
        href={explorerHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${t("View on explorer")}${label ? ` ${label}` : ""}`}
      >
        <ArrowUpRight className={CHIP_ARROW_CLASS} aria-hidden />
      </a>
    </span>
  )
}

export function AboutCard({ about, title = "About", plain = false, template }: Props) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)

  const description = template ? aboutTemplateText(template, t) : translateAboutDescription(about.description, t)
  // A template is written to its full four lines; only a listing's own longer text folds.
  const isLong = !template && typeof description === "string" && description.length > DESCRIPTION_CLAMP
  const shownDescription = !isLong || expanded ? description : `${description.slice(0, DESCRIPTION_CLAMP).trimEnd()}… `
  // The contract addresses are the header's link chips now (HeroAddressChips, D6): About is the text alone.
  const hasBody = typeof description === "string" ? description.trim().length > 0 : Boolean(description)
  if (!hasBody) return null

  return (
    <section
      className={
        plain ? "space-y-4" : "overflow-hidden rounded-radius-lg border border-border bg-surface-raised shadow-elev-1"
      }
    >
      <div
        className={
          plain ? "flex items-center justify-between gap-3" : "flex items-center justify-between gap-3 px-4 py-3"
        }
      >
        <h2
          className={cn("truncate", SECTION_TITLE_CLASS)}
        >
          {t(title)}
        </h2>
      </div>

      <SectionCardCopy className={plain ? undefined : "px-4"}>
        {shownDescription}
        {isLong ? (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            className="font-medium text-foreground transition-colors hover:text-foreground/70 focus-visible:outline-none focus-visible:underline"
          >
            {expanded ? t("Show less") : t("Show more")}
          </button>
        ) : null}
      </SectionCardCopy>

    </section>
  )
}
