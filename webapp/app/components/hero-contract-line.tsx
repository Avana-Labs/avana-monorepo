"use client"

import { useEffect, useState, type ReactNode } from "react"
import { ArrowUpRight, Check, Copy } from "@/app/components/icons"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { HeroContract } from "@/app/lib/detail-page/hero-contract"
import { shortContractAddress } from "@/app/lib/detail-page/contract-address"
import {
  identityToneStyle,
  isFeeTierLabel,
  networkToneId,
  venueIdentity,
  type IdentityToneId,
} from "@/app/lib/detail-page/identity-tones"
import { localizeFigureLabel } from "@/app/lib/format"
import { cn } from "@/lib/utils"

/**
 * A detail page's identity row, one line of small chips under the title, as Uniswap's pool page has
 * ("[icon] Sepolia | v3 | 0.05% | 0x1640…3adf"): the network (the market's chain icon and the network's name), the
 * venue (its logo and the rest of its name) and its fee tier for a pool or a Loop, or the Spoke or market for a Lend or
 * Borrow asset, then the contract's short address with a copy button. The network and venue chips each wear their own
 * colour (identity-tones.ts, one map for every detail page); the fee tier and the address stay neutral. It wraps chip
 * by chip on a phone. The full address chips with the explorer stay in the About section further down.
 */

/** Every chip's box: the same height as the row, so the row is one chip tall wherever it wraps. */
export const IDENTITY_CHIP_CLASS =
  "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[12px] font-medium leading-none"

/**
 * A chip in its own colour, the network's or the venue's: a light tint with the name in that colour. The colours come
 * from the CSS variables `identityToneStyle` sets on the chip, one pair per theme.
 */
export const IDENTITY_TONED_CHIP_CLASS = `${IDENTITY_CHIP_CLASS} bg-[color:var(--identity-tint)] text-[color:var(--identity-text)] dark:bg-[color:var(--identity-tint-dark)] dark:text-[color:var(--identity-text-dark)]`

/**
 * The network chip's box: toned. On a phone it shows where the row has room for it, beside the address alone (the Lend
 * and Borrow asset pages), so the title keeps one line of chips under it (Josue, 23 Dec 2026: it had been hidden on
 * every phone page since C21).
 */
export const IDENTITY_NETWORK_CHIP_CLASS = IDENTITY_TONED_CHIP_CLASS

/**
 * The network chip on a row that also has a venue, a fee tier or the Loop's "Borrow GHO" (pool and Loop pages): hidden
 * on a phone, where it pushed the address onto a second line (C21; Josue, 23 Dec 2026: no stacked lines). The header's
 * network switch names the network there.
 */
export const IDENTITY_NETWORK_CHIP_PHONE_HIDDEN_CLASS = `${IDENTITY_TONED_CHIP_CLASS} max-sm:hidden`

/** A neutral chip, the fee tier's and the address's: the inset grey, with the text in the foreground colour. */
export const IDENTITY_NEUTRAL_CHIP_CLASS = `${IDENTITY_CHIP_CLASS} bg-surface-inset text-foreground`

/** The logo at the start of the network and venue chips. */
export const IDENTITY_LOGO_CLASS = "size-3.5 rounded-full"

/** The row: chips side by side, wrapping cleanly on a phone; never shorter than one chip, loaded or loading. */
export const IDENTITY_ROW_CLASS = "mt-0 flex min-h-6 flex-wrap items-center gap-1.5"

/** The network's name as Uniswap writes it: the mode a page runs in. */
const NETWORK_NAMES: Readonly<Record<NetworkModeId, string>> = {
  sandbox: "Sandbox",
  "ethereum-sepolia": "Sepolia",
  anvil: "Anvil",
  "base-sepolia": "Base Sepolia",
}

/** The market's chain icon: Base and Solana markets carry their chain's mark, every other chain Ethereum's. */
export function chainIconSrc(chainLabel: string): string {
  const chain = chainLabel.trim().toLowerCase()
  if (chain === "base") return "/asset-icons/w64/base.webp"
  if (chain === "solana") return "/asset-icons/w64/sol.webp"
  if (chain === "ethereum") return "/asset-icons/w64/eth.webp"
  return "/asset-icons/w64/network.webp"
}

/** The network chip's text: the page's network mode, or the market's chain with network modes off. */
export function useIdentityNetworkName(chainLabel: string): string {
  const mode = useNetworkMode()
  return mode ? NETWORK_NAMES[mode] : chainLabel
}

/** The network chip's colour: the Sandbox's, the chain mode's, or the market's chain with network modes off. */
export function useIdentityNetworkTone(chainLabel: string): IdentityToneId {
  return networkToneId(useNetworkMode(), chainLabel)
}

/**
 * The venue a hero line names: the first label given, with a Borrow section's " LPs" suffix dropped
 * ("Balancer Stable LPs" → "Balancer Stable"). A lowercase slug or address ("ethereum", Sepolia's Hub label on a
 * debt reserve) is not a name and is skipped. Null when none is given.
 */
export function heroVenueLabel(...labels: readonly (string | null | undefined)[]): string | null {
  for (const label of labels) {
    const venue = label?.trim().replace(/\s+LPs$/i, "").trim()
    if (venue && !/^[a-z0-9-]+$/.test(venue)) return venue
  }
  return null
}

/**
 * The network chip's icon. UX19 (Josue, 5 Dec): a network mode wears the real Ethereum token, since Sandbox, Anvil and
 * Sepolia all run Ethereum (Base Sepolia, Base's); with modes off, the market's chain icon.
 */
export function useIdentityNetworkIcon(chainLabel: string): string {
  const mode = useNetworkMode()
  if (!mode) return chainIconSrc(chainLabel)
  return mode === "base-sepolia" ? chainIconSrc("base") : chainIconSrc("ethereum")
}

/** The network chip: the network's icon and name, in the network's colour. */
export function IdentityNetworkChip({ chainLabel, phoneHidden = false }: { chainLabel: string; phoneHidden?: boolean }) {
  const name = useIdentityNetworkName(chainLabel)
  const tone = useIdentityNetworkTone(chainLabel)
  const icon = useIdentityNetworkIcon(chainLabel)
  return (
    <span
      className={phoneHidden ? IDENTITY_NETWORK_CHIP_PHONE_HIDDEN_CLASS : IDENTITY_NETWORK_CHIP_CLASS}
      style={identityToneStyle(tone)}
      data-testid="identity-network-chip"
      data-tone={tone}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a tiny local chain icon at a fixed box */}
      <img src={icon} alt="" aria-hidden="true" width={14} height={14} className={IDENTITY_LOGO_CLASS} />
      <span>{name}</span>
    </span>
  )
}

/**
 * A venue chip: the venue's logo and the rest of its name ("v3 Stable" after Uniswap's mark), in the venue's colour.
 * The brand name the logo stands for is still read out.
 */
function IdentityVenueChip({ label }: { label: string }) {
  const venue = venueIdentity(label)
  return (
    <span
      className={IDENTITY_TONED_CHIP_CLASS}
      style={identityToneStyle(venue.tone)}
      data-testid="identity-fact-chip"
      data-kind="venue"
      data-tone={venue.tone}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a tiny local logo at a fixed box, as the market filters draw it */}
      <img src={venue.logoSrc} alt="" aria-hidden="true" width={14} height={14} className={IDENTITY_LOGO_CLASS} />
      {venue.lead ? <span className="sr-only">{`${venue.lead} `}</span> : null}
      <span>{venue.text}</span>
    </span>
  )
}

/** The contract chip: the short address, a copy button and, when the chain has an explorer, its link. */
function IdentityAddressChip({ contract }: { contract: HeroContract }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(id)
  }, [copied])
  return (
    <span className={cn(IDENTITY_NEUTRAL_CHIP_CLASS, "pr-1")} data-testid="identity-address-chip">
      {/* The same short form as the About chips: "0x7573…abcd", or "7xKX…9fQa" for a Solana address. */}
      <span className="font-data tabular-nums" title={contract.address}>
        {shortContractAddress(contract.address)}
      </span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(contract.address)
            .then(() => setCopied(true))
            .catch(() => {})
        }}
        className="tap-area relative inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${t("Copy address")} ${contract.address}`}
      >
        {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
        <span className="sr-only" role="status">
          {copied ? t("Copied") : ""}
        </span>
      </button>
      {contract.explorerHref ? (
        <a
          href={contract.explorerHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("View on explorer")}
          className="tap-area relative -ml-0.5 inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors [--tap-min:24px] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      ) : null}
    </span>
  )
}

export function HeroContractLine({
  venueLabel,
  chainLabel,
  contract,
  meta,
  addressPending = false,
  lead,
}: {
  /** What a phone's row starts with: the Loop title's "Borrow GHO" (HeroTitlePhoneTag, C25). */
  lead?: ReactNode
  /** The Spoke or market a Lend or Borrow asset is on ("Uniswap v3 Stable", "Avana Ethereum Hub"). */
  venueLabel?: string | null
  /** A pool's or a Loop's venue and fee tier, e.g. ["Uniswap v4", "0.30%"]; the venue leads when left out of it. */
  meta?: readonly string[]
  /** The market's chain ("Ethereum", "Base"), whose icon the network chip shows. */
  chainLabel: string
  /** The real contract, or null when services/convex has none. */
  contract: HeroContract | null | undefined
  /**
   * The loading shell before the page has read the contract (T4): the address chip's box, its text not shown yet,
   * so the row is its loaded width and wraps where the page's does.
   */
  addressPending?: boolean
}) {
  const venue = venueLabel?.trim() || null
  const facts = [
    ...(venue && !meta?.includes(venue) ? [venue] : []),
    ...(meta ?? []).filter(Boolean),
  ]

  return (
    <div className={IDENTITY_ROW_CLASS} data-testid="detail-identity-row">
      {lead}
      {/* One line on a phone: the network chip only beside the address alone. */}
      <IdentityNetworkChip chainLabel={chainLabel} phoneHidden={facts.length > 0 || lead != null} />
      {facts.map((fact) =>
        isFeeTierLabel(fact) ? (
          <span key={fact} className={IDENTITY_NEUTRAL_CHIP_CLASS} data-testid="identity-fact-chip" data-kind="fee">
            {localizeFigureLabel(fact)}
          </span>
        ) : (
          <IdentityVenueChip key={fact} label={fact} />
        ),
      )}
      {contract ? (
        <IdentityAddressChip contract={contract} />
      ) : addressPending && contract === undefined ? (
        <span className={`${IDENTITY_NEUTRAL_CHIP_CLASS} pr-1`} aria-hidden data-testid="identity-address-pending">
          {/* The short address's width, drawn by CSS (`.short-address-shape`): no zero address in the page's text. */}
          <span className="short-address-shape invisible font-data tabular-nums" />
          <span className="inline-flex size-5" />
        </span>
      ) : null}
    </div>
  )
}
