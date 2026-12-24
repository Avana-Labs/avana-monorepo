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
import { networkLabel } from "@/app/lib/chains"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isSafeExternalUrl } from "@/app/lib/safe-links"
import { cn } from "@/lib/utils"
import { SectionCardCopy } from "../ui"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { aboutTemplateText, type AboutTemplate } from "@/app/lib/detail-page/about-description"
import { localIconSrc } from "@/app/lib/local-asset-icons"

/** The token's own links, shown as chips only when its metadata has them. */
export type AboutTokenLinks = { websiteUrl?: string | null; xUrl?: string | null }

type Props = {
  about: AboutCardData
  title?: string
  compact?: boolean
  plain?: boolean
  links?: AboutTokenLinks
  /** The market type's About template, filled from the page's config; replaces the listing's own text when given. */
  template?: AboutTemplate
}

/** The token row becomes the address chip; the oracle row is left to Oracle Configuration, which shows it. */
const TOKEN_ROW_LABEL = "Token Contract Address"
const ORACLE_ROW_LABEL = "Oracle Router Address"

/** Collapsed description length before a "read more" toggle appears. */
const DESCRIPTION_CLAMP = 280

/**
 * C28 (Josue, 7 Dec 2026): a phone folds any description longer than about four of its lines (15px on a 375px screen,
 * ~45 characters a line), templates included, behind the same Show more as desktop.
 */
const PHONE_DESCRIPTION_CLAMP = 180

function translateAboutDescription(description: string, t: (key: string) => string) {
  const lendMatch = description.match(
    /^(.*?) \((.*?)\) is a single-asset (?:supply|deposit) market on Avana\. (?:Suppliers|Depositors) earn the (?:supply|deposit) APY( plus active rewards)? from borrower interest, net of the reserve factor\. Yield tracks utilization, so the page focuses on the live (?:supply|deposit) rate, the (?:supply|deposit)\/utilization mix, and the latest risk posture for this (stablecoin|tier-[a-z]+) market\.$/,
  )
  if (lendMatch) {
    const [, name, symbol, rewardsClause = "", marketType] = lendMatch
    return t(
      "{name} ({symbol}) is a single-asset deposit market on Avana. Depositors earn the deposit APY{rewardsClause} from borrower interest, net of the reserve factor. Yield tracks utilization, so the page focuses on the live deposit rate, the deposit/utilization mix, and the latest risk posture for this {marketType} market.",
    )
      .replace("{name}", name)
      .replace("{symbol}", symbol)
      .replace("{rewardsClause}", rewardsClause)
      .replace("{marketType}", marketType)
  }

  // The Earn page's own text when the listing has none (lend-detail/detail-base.ts).
  const lendBaseMatch = description.match(
    /^(.*?) \((.*?)\) is a (?:supply|deposit) market on Avana\. (?:Suppliers|Depositors) earn interest paid by borrowers, and the rate follows how much of the asset is borrowed\.$/,
  )
  if (lendBaseMatch) {
    const [, name, symbol] = lendBaseMatch
    return t(
      "{name} ({symbol}) is a deposit market on Avana. Depositors earn interest paid by borrowers, and the rate follows how much of the asset is borrowed.",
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

/**
 * The chain's icon: from the explorer host, else the network mode, else the generic network mark. Oracle
 * Configuration's address chips use it too (`aboutChipIconSrc`).
 */
function chainIconSrc(explorerHref: string | null, mode: string | null, address?: string | null): string {
  const host = hostOf(explorerHref)
  if (/(^|\.)solscan\.io$/.test(host) || (address && !isEvmAddress(address) && isBase58Address(address))) {
    return localIconSrc("/asset-icons/sol.png")
  }
  if (/(^|\.)basescan\.org$/.test(host) || mode === "base-sepolia") return localIconSrc("/asset-icons/base.png")
  if (/(^|\.)etherscan\.io$/.test(host) || mode === "ethereum-sepolia") return localIconSrc("/asset-icons/eth.png")
  return localIconSrc("/asset-icons/network.png")
}

/** Chip hover: the explorer arrow slides up-right and the copy icon pops, a small cue that the chip acts. */
const CHIP_ARROW_CLASS = "size-3.5 transition-transform duration-200 group-hover/chip:-translate-y-0.5 group-hover/chip:translate-x-0.5 motion-reduce:transition-none"
const CHIP_COPY_CLASS = "size-3.5 text-muted-foreground transition-transform duration-200 group-hover/chip:scale-110 motion-reduce:transition-none"

const CHIP_CLASS =
  "group/chip inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-background px-2.5 text-[13px] font-medium leading-none text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** The About card shows at most this many link chips. */
const MAX_ABOUT_CHIPS = 4

/**
 * The link chips' row. A row too narrow for every chip wraps onto further lines, each chip whole with its full short
 * address, never cut at the screen's edge (QA, 3 Dec 2026: at 390px a sideways-scrolling row cut "Vault 0x0E…").
 * `relative` keeps each chip's sr-only status text inside the row.
 */
const ABOUT_LINK_CHIPS_ROW_CLASS = "relative flex flex-wrap items-center gap-2"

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
        className="tap-area relative inline-flex items-center text-muted-foreground transition-colors [--tap-min:28px] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${t("View on explorer")}${label ? ` ${label}` : ""}`}
      >
        <ArrowUpRight className={CHIP_ARROW_CLASS} aria-hidden />
      </a>
    </span>
  )
}

/**
 * Uniswap's token links under the About text: the token address chip (chain icon, short address, copy), the
 * explorer, then the market's contracts as labelled address chips ("Vault 0x23e6...4020"). At most four show, in that
 * order (the website and X only fill a free slot: the hero already links them); a narrow column wraps them onto more
 * lines. Only links the page really has render: no explorer on a local chain, and the website and X only from the
 * token's metadata.
 */
function AboutLinkChips({
  token,
  others,
  links,
  lpToken = false,
}: {
  token: AboutStat | undefined
  others: readonly AboutStat[]
  links?: AboutTokenLinks
  /** A pool market's token is its LP wrapper: its chip is named so. */
  lpToken?: boolean
}) {
  const { t } = useTranslation()
  const mode = useNetworkMode()

  // The Sandbox's contracts are simulated: their addresses are not on the network an explorer shows, so no link.
  const sandbox = mode === "sandbox"
  const address = token ? statAddress(token) : null
  const explorerHref = !sandbox && token && isSafeExternalUrl(token.href) ? token.href : null
  const websiteUrl = isSafeExternalUrl(links?.websiteUrl) ? links.websiteUrl : null
  const xUrl = isSafeExternalUrl(links?.xUrl) ? links.xUrl : null

  const chips: React.ReactNode[] = []
  if (address) {
    chips.push(
      <AddressChip
        key="token"
        address={address}
        label={lpToken ? t("LP token") : undefined}
        iconSrc={chainIconSrc(explorerHref, mode, address)}
        help={ABOUT_CONTRACT_ADDRESS_HELP[TOKEN_ROW_LABEL]}
        testId="about-address-chip"
      />,
    )
  }
  if (explorerHref) {
    chips.push(
      <a
        key="explorer"
        href={explorerHref}
        target="_blank"
        rel="noopener noreferrer"
        className={CHIP_CLASS}
        aria-label={t("View on explorer")}
        data-testid="about-explorer-chip"
      >
        <span>{explorerName(explorerHref) ?? t("Explorer")}</span>
        <ArrowUpRight className={cn(CHIP_ARROW_CLASS, "text-muted-foreground")} aria-hidden />
      </a>,
    )
  }
  for (const stat of others) {
    const statAddr = statAddress(stat)
    const href = !sandbox && isSafeExternalUrl(stat.href) ? stat.href : null
    if (statAddr) {
      chips.push(
        <AddressChip
          key={stat.label}
          address={statAddr}
          // The same chain icon as the token's chip, so every contract chip reads the same way.
          iconSrc={chainIconSrc(href ?? explorerHref, mode, statAddr)}
          label={contractChipLabel(stat.label, t)}
          explorerHref={href}
          help={ABOUT_CONTRACT_ADDRESS_HELP[stat.label]}
          testId="about-contract-chip"
        />,
      )
    }
  }
  if (websiteUrl) {
    chips.push(
      <a key="website" href={websiteUrl} target="_blank" rel="noopener noreferrer" className={CHIP_CLASS}>
        <Globe className="size-3.5 text-muted-foreground" aria-hidden />
        <span>{t("Website")}</span>
      </a>,
    )
  }
  if (xUrl) {
    chips.push(
      <a key="x" href={xUrl} target="_blank" rel="noopener noreferrer" className={CHIP_CLASS}>
        <XGlyph />
        <span>X</span>
      </a>,
    )
  }

  return (
    <div className={ABOUT_LINK_CHIPS_ROW_CLASS} data-testid="about-link-chips">
      {chips.slice(0, MAX_ABOUT_CHIPS)}
    </div>
  )
}

export function AboutCard({ about, title = "About", plain = false, links, template }: Props) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)

  // On the testnet the chain reads by its own name ("on Avana on Ethereum Sepolia"); the Sandbox shows mainnet's markets.
  const sandbox = useNetworkMode() === "sandbox"
  const named = template && "chain" in template && !sandbox ? { ...template, chain: networkLabel(template.chain.toLowerCase()) } : template
  const description = named ? aboutTemplateText(named, t) : translateAboutDescription(about.description, t)
  // A template is written to its full four lines; only a listing's own longer text folds.
  const isLong = !template && typeof description === "string" && description.length > DESCRIPTION_CLAMP
  const shownDescription = !isLong || expanded ? description : `${description.slice(0, DESCRIPTION_CLAMP).trimEnd()}… `
  const isPhoneLong = typeof description === "string" && description.length > PHONE_DESCRIPTION_CLAMP
  const tokenStat = about.stats.find((stat) => stat.label === TOKEN_ROW_LABEL)
  // Only contract rows (an address the chip can show and copy): figures such as a price, the source DEX, the Spoke or
  // an LTV belong to Key Statistics and the other sections, not to the About links.
  const visibleStats = about.stats.filter(
    (stat) =>
      stat.label !== "Deployed On" &&
      stat.label !== TOKEN_ROW_LABEL &&
      stat.label !== ORACLE_ROW_LABEL &&
      statAddress(stat) != null,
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
          className={cn("min-w-0 break-words", SECTION_TITLE_CLASS)}
        >
          {t(title)}
        </h2>
      </div>

      <SectionCardCopy className={plain ? undefined : "px-4"}>
        <span className={cn(isPhoneLong && !expanded && "max-sm:line-clamp-4")} data-testid="about-description">
          {shownDescription}
        </span>
        {isLong || isPhoneLong ? (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            className={cn(
              "font-medium text-foreground transition-colors hover:text-foreground/70 focus-visible:outline-none focus-visible:underline max-sm:mt-1 max-sm:block",
              // A description only a phone folds shows its Show more on phones only.
              !isLong && "sm:hidden",
            )}
          >
            {expanded ? t("Show less") : t("Show more")}
          </button>
        ) : null}
      </SectionCardCopy>

      {showLinks ? (
        <div className={plain ? undefined : "px-4 pb-3"}>
          <AboutLinkChips token={tokenStat} others={visibleStats} links={links} lpToken={template?.kind === "pool" || template?.kind === "poolFullRange"} />
        </div>
      ) : null}

    </section>
  )
}
