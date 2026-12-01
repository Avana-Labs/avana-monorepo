"use client"

import * as React from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ArrowUpRight, Check, Copy, Globe } from "@/app/components/icons"
import type { AboutCard as AboutCardData } from "@/app/lib/borrow-detail"
import { ABOUT_CONTRACT_ADDRESS_HELP } from "@/app/lib/detail-page/about-contract-addresses"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isSafeExternalUrl } from "@/app/lib/safe-links"
import { SectionCardCopy } from "../ui"

/** The token's own links, shown as chips only when its metadata has them. */
export type AboutTokenLinks = { websiteUrl?: string | null; xUrl?: string | null }

type Props = {
  about: AboutCardData
  title?: string
  compact?: boolean
  plain?: boolean
  links?: AboutTokenLinks
}

/** The token row becomes the address chip; the oracle row is left to Oracle Configuration, which shows it. */
const TOKEN_ROW_LABEL = "Token Contract Address"
const ORACLE_ROW_LABEL = "Oracle Router Address"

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

  return t(description)
}

type AboutStat = AboutCardData["stats"][number]

/** The row's full address: the one services/convex sent, else the one in its explorer link. */
function statAddress(stat: AboutStat): string | null {
  if (stat.address && /^0x[0-9a-fA-F]{40}$/.test(stat.address)) return stat.address
  return stat.href?.match(/\/address\/(0x[0-9a-fA-F]{40})\/?$/)?.[1] ?? null
}

function hostOf(href: string | null): string {
  if (!href) return ""
  try {
    return new URL(href).hostname
  } catch {
    return ""
  }
}

/** The explorer's own name from its host (Etherscan, Basescan), else null for the generic "Explorer". */
function explorerName(href: string): string | null {
  const host = hostOf(href)
  if (/(^|\.)basescan\.org$/.test(host)) return "Basescan"
  if (/(^|\.)etherscan\.io$/.test(host)) return "Etherscan"
  return null
}

/** The chain's icon: from the explorer host, else the network mode, else the generic network mark. */
function chainIconSrc(explorerHref: string | null, mode: string | null): string {
  const host = hostOf(explorerHref)
  if (/(^|\.)basescan\.org$/.test(host) || mode === "base-sepolia") return "/asset-icons/w64/base.webp"
  if (/(^|\.)etherscan\.io$/.test(host) || mode === "ethereum-sepolia") return "/asset-icons/w64/eth.webp"
  return "/asset-icons/w64/network.webp"
}

const CHIP_CLASS =
  "inline-flex h-9 items-center gap-2 rounded-full border border-border bg-background px-3 text-[14px] font-medium leading-none text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

function XGlyph() {
  return (
    <svg className="size-3.5 fill-current" viewBox="0 0 28 28" aria-hidden="true">
      <path d="M16.093 12.7389L24.283 3H22.3422L15.2308 11.4562L9.55101 3H3L11.589 15.7872L3 26H4.94088L12.4507 17.07L18.449 26H25L16.0925 12.7389H16.093ZM13.4347 15.8999L12.5644 14.6266L5.6402 4.49462H8.62127L14.2092 12.6714L15.0795 13.9448L22.3431 24.5733H19.3621L13.4347 15.9004V15.8999Z" />
    </svg>
  )
}

/** True when the About card has at least one link chip to show. */
function hasAboutLinks(token: AboutStat | undefined, links?: AboutTokenLinks): boolean {
  return (
    Boolean(token && (statAddress(token) || isSafeExternalUrl(token.href))) ||
    isSafeExternalUrl(links?.websiteUrl) ||
    isSafeExternalUrl(links?.xUrl)
  )
}

/**
 * Uniswap's token links under the About text: the address chip (chain icon, short address, copy), then the explorer,
 * the website and X. Only links the page really has render: no explorer on a local chain, and the website and X only
 * from the token's metadata.
 */
function AboutLinkChips({ token, links }: { token: AboutStat | undefined; links?: AboutTokenLinks }) {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(id)
  }, [copied])

  const address = token ? statAddress(token) : null
  const explorerHref = token && isSafeExternalUrl(token.href) ? token.href : null
  const websiteUrl = isSafeExternalUrl(links?.websiteUrl) ? links.websiteUrl : null
  const xUrl = isSafeExternalUrl(links?.xUrl) ? links.xUrl : null

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="about-link-chips">
      {address ? (
        <button
          type="button"
          className={CHIP_CLASS}
          title={address}
          aria-label={`${t("Copy address")} ${address}`}
          onClick={() => {
            void navigator.clipboard
              ?.writeText(address)
              .then(() => setCopied(true))
              .catch(() => {})
          }}
          data-testid="about-address-chip"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny local chain icon at a fixed box */}
          <img
            src={chainIconSrc(explorerHref, mode)}
            alt=""
            aria-hidden="true"
            width={16}
            height={16}
            className="size-4 rounded-full"
          />
          <span className="font-data tabular-nums">{`${address.slice(0, 6)}...${address.slice(-4)}`}</span>
          {copied ? (
            <Check className="size-3.5 text-muted-foreground" aria-hidden />
          ) : (
            <Copy className="size-3.5 text-muted-foreground" aria-hidden />
          )}
          <span className="sr-only" role="status">
            {copied ? t("Copied") : ""}
          </span>
        </button>
      ) : null}
      {explorerHref ? (
        <a
          href={explorerHref}
          target="_blank"
          rel="noopener noreferrer"
          className={CHIP_CLASS}
          aria-label={t("View on explorer")}
          data-testid="about-explorer-chip"
        >
          <span>{explorerName(explorerHref) ?? t("Explorer")}</span>
          <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden />
        </a>
      ) : null}
      {websiteUrl ? (
        <a href={websiteUrl} target="_blank" rel="noopener noreferrer" className={CHIP_CLASS}>
          <Globe className="size-3.5 text-muted-foreground" aria-hidden />
          <span>{t("Website")}</span>
        </a>
      ) : null}
      {xUrl ? (
        <a href={xUrl} target="_blank" rel="noopener noreferrer" className={CHIP_CLASS}>
          <XGlyph />
          <span>X</span>
        </a>
      ) : null}
    </div>
  )
}

export function AboutCard({ about, title = "About", compact = false, plain = false, links }: Props) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)

  const description = translateAboutDescription(about.description, t)
  const isLong = typeof description === "string" && description.length > DESCRIPTION_CLAMP
  const shownDescription = !isLong || expanded ? description : `${description.slice(0, DESCRIPTION_CLAMP).trimEnd()}… `
  const tokenStat = about.stats.find((stat) => stat.label === TOKEN_ROW_LABEL)
  const visibleStats = about.stats.filter(
    (stat) => stat.label !== "Deployed On" && stat.label !== TOKEN_ROW_LABEL && stat.label !== ORACLE_ROW_LABEL,
  )
  const showLinks = hasAboutLinks(tokenStat, links)
  const hasBody =
    (typeof description === "string" ? description.trim().length > 0 : Boolean(description)) ||
    visibleStats.length > 0 ||
    showLinks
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
          className={
            compact
              ? "truncate text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]"
              : "truncate text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]"
          }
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

      {showLinks ? (
        <div className={plain ? undefined : "px-4 pb-3"}>
          <AboutLinkChips token={tokenStat} links={links} />
        </div>
      ) : null}

      {visibleStats.length > 0 ? (
        <dl className={plain ? "text-[14px]" : "px-4 pb-2 text-[14px]"}>
          {visibleStats.map((s) => {
            const help = ABOUT_CONTRACT_ADDRESS_HELP[s.label]
            return (
              <div key={s.label} className="flex items-center justify-between gap-4 py-2.5">
                <dt className="flex min-w-0 items-center gap-1.5 text-text-low">
                  <span className={s.href ? "min-w-0 truncate" : "truncate"}>{t(s.label)}</span>
                  {help ? <ActionMetricHelp text={help} topic={s.label} /> : null}
                </dt>
                <dd className="min-w-0 truncate text-right font-data font-medium tabular-nums text-text-extra-high">
                  {s.href ? (
                    <a
                      href={s.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center justify-end gap-2 text-text-extra-high transition-colors hover:text-text-high"
                    >
                      <span className="truncate font-data font-medium tabular-nums">{t(s.value)}</span>
                      <ArrowUpRight
                        className="size-4 shrink-0 text-text-low transition-colors group-hover:text-text-high"
                        aria-hidden
                      />
                    </a>
                  ) : (
                    t(s.value)
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      ) : null}
    </section>
  )
}
