"use client"

import { useEffect, useState } from "react"
import { ArrowUpRight, Check, Copy } from "@/app/components/icons"
import { BUTTON_CONTROL_SIZE_CLASS, SECONDARY_BUTTON_LOOK_CLASS } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isBase58Address, isEvmAddress, solscanAccountAddress } from "@/app/lib/detail-page/contract-address"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { isSafeExternalUrl } from "@/app/lib/safe-links"
import { cn } from "@/lib/utils"

/**
 * A detail page's contract addresses as short link chips in the header ("Contract ↗", "Vault ↗", "Risk manager ↗",
 * "Oracle ↗"), in place of the round website, X and share buttons. Each chip opens the address on the network's
 * explorer, or copies it on a chain without one (Anvil); the full address is in its tooltip and a copy button sits at
 * its end. The addresses are the page's own contract rows (services/convex, or the Sandbox's snapshot), never made up.
 */

export type HeroAddressRow = { label: string; value?: string; href?: string; address?: string }

/** The About rows the header names, in this order, with their short labels. */
const ROW_LABELS: readonly (readonly [string, string])[] = [
  ["Token Contract Address", "Contract"],
  ["Vault Contract Address", "Vault"],
  ["Risk Manager Address", "Risk manager"],
  ["Oracle Router Address", "Oracle"],
]

export type HeroAddressChip = { label: string; address: string; href: string | null }

/** A row's full address: the one it carries, else the one in its explorer link (`/address/0x…`, Solscan's account). */
function rowAddress(row: HeroAddressRow): string | null {
  if (isEvmAddress(row.address) || isBase58Address(row.address)) return row.address ?? null
  return row.href?.match(/\/address\/(0x[0-9a-fA-F]{40})\/?$/)?.[1] ?? solscanAccountAddress(row.href)
}

/** The chips a page's contract rows give, in the header's order; a row without an address gives none. */
export function heroAddressChips(
  rows: readonly HeroAddressRow[] | undefined,
  { sandbox = false }: { sandbox?: boolean } = {},
): HeroAddressChip[] {
  return ROW_LABELS.flatMap(([rowLabel, label]) => {
    // The Sandbox simulates its oracle (Oracle Configuration says so): its oracle row names no real contract.
    if (sandbox && label === "Oracle") return []
    const row = rows?.find((entry) => entry.label === rowLabel)
    const address = row ? rowAddress(row) : null
    if (!row || !address) return []
    return [{ label, address, href: isSafeExternalUrl(row.href) ? (row.href ?? null) : null }]
  })
}

/** The secondary look (B2) at the 28px control size: one compact line of chips. */
const CHIP_CLASS = cn(
  SECONDARY_BUTTON_LOOK_CLASS,
  BUTTON_CONTROL_SIZE_CLASS,
  "inline-flex shrink-0 items-center whitespace-nowrap font-medium",
)

function AddressLinkChip({ chip }: { chip: HeroAddressChip }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(id)
  }, [copied])
  const copy = () => {
    void navigator.clipboard
      ?.writeText(chip.address)
      .then(() => setCopied(true))
      .catch(() => {})
  }
  const label = t(chip.label)
  const copyIcon = copied ? <Check aria-hidden /> : <Copy aria-hidden />
  return (
    <span className={cn(CHIP_CLASS, "gap-1 pr-1")} data-testid="hero-address-chip" title={chip.address}>
      {chip.href ? (
        <a
          href={chip.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 focus-visible:outline-none focus-visible:underline"
          aria-label={`${t("View on explorer")} ${label} ${chip.address}`}
        >
          {label}
          <ArrowUpRight aria-hidden />
        </a>
      ) : (
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center focus-visible:outline-none focus-visible:underline"
          aria-label={`${t("Copy address")} ${label} ${chip.address}`}
        >
          {label}
        </button>
      )}
      <button
        type="button"
        onClick={copy}
        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${t("Copy address")} ${label}`}
        data-testid="hero-address-copy"
      >
        {copyIcon}
      </button>
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </span>
  )
}

/**
 * The chips' box: one compact line, right-aligned; from lg a fixed width that holds all four chips, so the page and its
 * loading shell (which cannot know how many a page has) give the header the same box (loading-shell-parity).
 */
const ROW_CLASS = "flex flex-wrap items-center justify-end gap-1.5 lg:w-[29rem]"

/** The header's chips: one compact line, wrapping chip by chip on a narrow screen. */
export function HeroAddressChips({ rows }: { rows: readonly HeroAddressRow[] | undefined }) {
  const chips = heroAddressChips(rows, { sandbox: useIsSandbox() })
  // No rows yet: the empty box keeps the header the shell drew.
  if (chips.length === 0) return <div className={ROW_CLASS} data-testid="hero-address-chips" />
  return (
    <div className={cn("relative", ROW_CLASS)} data-testid="hero-address-chips">
      {chips.map((chip) => (
        <AddressLinkChip key={chip.label} chip={chip} />
      ))}
    </div>
  )
}

/** The loading shell's chips: bars of the chips' height and usual widths, so the header row keeps its size. */
export function HeroAddressChipsPlaceholder() {
  return (
    <div className={ROW_CLASS} aria-hidden data-testid="hero-address-chips-placeholder">
      {["w-[88px]", "w-[66px]", "w-[112px]"].map((width) => (
        <Skeleton key={width} className={cn("h-7 rounded-radius-control-secondary", width)} />
      ))}
    </div>
  )
}
