"use client"

import * as React from "react"
import { ArrowUpRight, Check, Copy, Globe } from "@/app/components/icons"
import type { AboutCard as AboutCardData } from "@/app/lib/borrow-detail"
import { ABOUT_CONTRACT_ADDRESS_HELP } from "@/app/lib/detail-page/about-contract-addresses"
import {
  isBase58Address,
  isEvmAddress,
  shortContractAddress,
  solscanAccountAddress,
} from "@/app/lib/detail-page/contract-address"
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

/**
 * The row's full address: the one services/convex sent (EVM or Solana base58), else the one in its explorer link
 * (`/address/0x…`, or a Solscan `/account/<base58>`).
 */
function statAddress(stat: AboutStat): string | null {
  if (isEvmAddress(stat.address) || isBase58Address(stat.address)) return stat.address
  return stat.href?.match(/\/address\/(0x[0-9a-fA-F]{40})\/?$/)?.[1] ?? solscanAccountAddress(stat.href)
}

function hostOf(href: string | null): string {
  if (!href) return ""
  try {
    return new URL(href).hostname
  } catch {
    return ""
  }
}

/** The explorer's own name from its host (Etherscan, Basescan, Solscan), else null for the generic "Explorer". */
function explorerName(href: string): string | null {
  const host = hostOf(href)
  if (/(^|\.)solscan\.io$/.test(host)) return "Solscan"
  if (/(^|\.)basescan\.org$/.test(host)) return "Basescan"
  if (/(^|\.)etherscan\.io$/.test(host)) return "Etherscan"
  return null
}

/** The chain's icon: from the explorer host, else the network mode, else the generic network mark. */
function chainIconSrc(explorerHref: string | null, mode: string | null, address?: string | null): string {
  const host = hostOf(explorerHref)
  if (/(^|\.)solscan\.io$/.test(host) || (address && !isEvmAddress(address) && isBase58Address(address))) {
    return "/asset-icons/w64/sol.webp"
  }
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

/** The chip's short name for a contract row: "Vault Contract Address" reads "Vault". */
function contractChipLabel(label: string, t: (key: string) => string): string {
  if (label === "Vault Contract Address") return t("Vault")
  if (label === "Risk Manager Address") return t("Risk Manager")
  // A row labelled with its own (shortened) address gets no name: the chip already shows the address.
  if (/^[0-9A-Za-z]{3,10}(\.\.\.|…)[0-9A-Za-z]{3,10}$/.test(label) || /^(0x)?[0-9A-Za-z]{32,64}$/.test(label)) return ""
  const short = label.replace(/ (Contract )?Address$/, "")
  return t(short)
}

/** True when the About card has at least one chip to show. */
function hasAboutLinks(token: AboutStat | undefined, others: readonly AboutStat[], links?: AboutTokenLinks): boolean {
  return (
    Boolean(token && (statAddress(token) || isSafeExternalUrl(token.href))) ||
    others.length > 0 ||
    isSafeExternalUrl(links?.websiteUrl) ||
    isSafeExternalUrl(links?.xUrl)
  )
}

/**
 * One address chip: a leading chain icon (the token) or a short name ("Vault"), the short address and a copy icon,
 * then an explorer arrow when the row has an explorer link.
 */
function AddressChip({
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
        <Copy className="size-3.5 text-muted-foreground" aria-hidden />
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
        <ArrowUpRight className="size-3.5" aria-hidden />
      </a>
    </span>
  )
}

/**
 * Uniswap's token links under the About text: the token address chip (chain icon, short address, copy), the explorer,
 * the website and X, then the market's other contracts as labelled address chips ("Vault 0x23e6...4020"). Only links
 * the page really has render: no explorer on a local chain, and the website and X only from the token's metadata.
 */
function AboutLinkChips({
  token,
  others,
  links,
}: {
  token: AboutStat | undefined
  others: readonly AboutStat[]
  links?: AboutTokenLinks
}) {
  const { t } = useTranslation()
  const mode = useNetworkMode()

  const address = token ? statAddress(token) : null
  const explorerHref = token && isSafeExternalUrl(token.href) ? token.href : null
  const websiteUrl = isSafeExternalUrl(links?.websiteUrl) ? links.websiteUrl : null
  const xUrl = isSafeExternalUrl(links?.xUrl) ? links.xUrl : null

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="about-link-chips">
      {address ? (
        <AddressChip
          address={address}
          iconSrc={chainIconSrc(explorerHref, mode, address)}
          help={ABOUT_CONTRACT_ADDRESS_HELP[TOKEN_ROW_LABEL]}
          testId="about-address-chip"
        />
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
      {others.map((stat) => {
        const statAddr = statAddress(stat)
        const href = isSafeExternalUrl(stat.href) ? stat.href : null
        if (statAddr) {
          return (
            <AddressChip
              key={stat.label}
              address={statAddr}
              label={contractChipLabel(stat.label, t)}
              explorerHref={href}
              help={ABOUT_CONTRACT_ADDRESS_HELP[stat.label]}
              testId="about-contract-chip"
            />
          )
        }
        // A row without an address keeps its label and value, as a plain chip.
        const content = (
          <>
            <span className="text-muted-foreground">{t(stat.label)}</span>
            <span className="font-data tabular-nums">{t(stat.value)}</span>
            {href ? <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden /> : null}
          </>
        )
        return href ? (
          <a key={stat.label} href={href} target="_blank" rel="noopener noreferrer" className={CHIP_CLASS}>
            {content}
          </a>
        ) : (
          <span key={stat.label} className={CHIP_CLASS.replace(" hover:bg-hover", "")}>
            {content}
          </span>
        )
      })}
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
  const showLinks = hasAboutLinks(tokenStat, visibleStats, links)
  const hasBody =
    (typeof description === "string" ? description.trim().length > 0 : Boolean(description)) || showLinks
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
          <AboutLinkChips token={tokenStat} others={visibleStats} links={links} />
        </div>
      ) : null}

    </section>
  )
}
