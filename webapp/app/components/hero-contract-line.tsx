"use client"

import { ArrowUpRight, Copy } from "@/app/components/icons"
import { NetworkBadge, useNetworkBadgeLabel } from "@/app/components/network-badge"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { HeroContract } from "@/app/lib/detail-page/hero-contract"
import { isEvmAddress, shortContractAddress } from "@/app/lib/detail-page/contract-address"

const ADDRESS_TEXT = "text-[15px] font-medium leading-none text-foreground/75"

/** The dot between meta items. */
function MetaDot() {
  return <span aria-hidden className="text-foreground/35">·</span>
}

/**
 * Detail-hero network line: "Asset on Ethereum | ⧉ 0x7573 ↗", or with `meta` a market's facts in a row:
 * "Ethereum · Uniswap v4 · 0.30% · ⧉ 0x52e6...71Ca ↗". The address comes only from services/convex (the release
 * manifest), checksummed; without one the line shows the chain (and meta) only.
 */
export function HeroContractLine({
  contextLabel,
  chainLabel,
  contract,
  meta,
}: {
  /** Untranslated lead-in, e.g. "Asset on"; left out when `meta` is given. */
  contextLabel?: string
  /** A market's facts after the chain, e.g. ["Uniswap v4", "0.30%"]; the address is shortened at both ends. */
  meta?: readonly string[]
  /** Chain name shown after the lead-in, e.g. "Ethereum". */
  chainLabel: string
  /** The real contract, or null when services/convex has none. */
  contract: HeroContract | null | undefined
}) {
  const { t } = useTranslation()
  const badgeLabel = useNetworkBadgeLabel()

  return (
    <div className={`mt-0 flex flex-wrap items-center text-[15px] font-medium text-foreground/75 ${meta ? "gap-2" : "gap-3"}`}>
      <span className="inline-flex items-center gap-2">
        {meta || !contextLabel ? null : <span className="leading-none">{t(contextLabel)}</span>}
        {badgeLabel ? <NetworkBadge label={badgeLabel} /> : <span className="leading-none text-foreground">{t(chainLabel)}</span>}
      </span>
      {meta?.filter(Boolean).map((item) => (
        <span key={item} className="inline-flex items-center gap-2">
          <MetaDot />
          <span className="leading-none">{item}</span>
        </span>
      ))}
      {contract ? (
        <>
          {meta ? <MetaDot /> : <span aria-hidden className="h-5 w-px bg-border" />}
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
              {/* EVM keeps its first six characters ("0x7573"); a Solana address reads "7xKX…9fQa". */}
              <span>{isEvmAddress(contract.address) && !meta ? contract.address.slice(0, 6) : shortContractAddress(contract.address)}</span>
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
