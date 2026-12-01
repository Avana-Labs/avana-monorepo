"use client"

import { useMemo } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { feedFor, sandboxOracleConfiguration } from "@/app/lib/sandbox-mode/oracle"
import { sandboxTopHolders } from "@/app/lib/sandbox-mode/top-holders"
import { OracleConfigurationSection, type OracleConfiguration } from "./oracle-configuration"
import { TopHoldersSection, type TopHoldersVariant } from "./top-holders"

/**
 * The Oracle Configuration and top-holders sections of a detail page, with their data: the
 * Sandbox simulates both from the market's figures; a chain mode reads what its deployment
 * records (the oracle contract and price). Each page mounts them with one line.
 */

type Scope = "lend" | "asset" | "pool" | "loop"

const nowSeconds = () => Math.floor(Date.now() / 1000)

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

type AddressRow = { salt?: string; label?: string; address?: string; href?: string }

/** The page's oracle row among its contract addresses (the about card's "oracle" slot). */
function oracleRowOf(rows: readonly AddressRow[] | undefined): AddressRow | undefined {
  return rows?.find((row) => row.salt === "oracleRouter")
}

function useChainOracleRows(scope: Scope, slug: string, enabled: boolean) {
  const lend = useQuery(api.contractAddresses.listLendAddresses, enabled && scope === "lend" ? { marketSlug: slug } : "skip")
  const asset = useQuery(api.contractAddresses.listAssetAddresses, enabled && scope === "asset" ? { assetSlug: slug } : "skip")
  const pool = useQuery(
    api.contractAddresses.listPoolAddresses,
    enabled && (scope === "pool" || scope === "loop") ? { poolSlug: slug } : "skip",
  )
  return (lend ?? asset ?? pool) as readonly AddressRow[] | undefined
}

export function DetailOracle({
  scope,
  slug,
  symbol,
  pairSymbol,
  priceUsd,
}: {
  scope: Scope
  /** The page's market/asset/pool slug (for Loop, the LP pool slug). */
  slug: string
  /** The priced token (for LP collateral, the pair's first token). */
  symbol: string
  /** LP collateral: the pair's other token. */
  pairSymbol?: string
  /** The price the page shows for it. */
  priceUsd: number | null | undefined
}) {
  const sandbox = useIsSandbox()
  const priceFor = useCanonicalPriceFor()
  const lp = scope === "pool" || scope === "loop"
  const rows = useChainOracleRows(scope, slug, !sandbox)
  const oracle = useMemo<OracleConfiguration | null>(() => {
    const price = priceUsd ?? priceFor(symbol) ?? null
    if (sandbox) {
      return price != null && price > 0
        ? sandboxOracleConfiguration({ slug: `${scope}:${slug}`, symbol, pairSymbol, priceUsd: price, lp, nowSeconds: nowSeconds() })
        : null
    }
    // The about card's "oracle" slot: the LPOracle for LP collateral, the Spoke's Aave oracle for an asset.
    const row = oracleRowOf(rows)
    return {
      kind: lp ? "lp" : "asset",
      symbol,
      oraclePriceUsd: price,
      // Not indexed yet: the chart and the update time stay out until the deployment records them.
      oracleUpdatedAt: null,
      marketPriceUsd: null,
      priceSource: row?.address
        ? { label: `${lp ? "LPOracle" : "Aave Oracle"} · ${shortAddress(row.address)}`, href: row.href || null }
        : null,
      feeds: lp && pairSymbol ? [feedFor(symbol), feedFor(pairSymbol)] : [feedFor(symbol)],
    }
  }, [lp, pairSymbol, priceFor, priceUsd, rows, sandbox, scope, slug, symbol])
  if (!oracle) return null
  return <OracleConfigurationSection oracle={oracle} />
}

const VARIANT: Record<Scope, TopHoldersVariant> = {
  lend: "depositors",
  asset: "borrowers",
  pool: "collateral",
  loop: "loopers",
}

export function DetailTopHolders({
  scope,
  slug,
  symbol,
  totalUsd,
  priceUsd,
  maxLeverage,
}: {
  scope: Scope
  slug: string
  /** Token the amounts are in; omitted for USD-valued positions (LP collateral, loops). */
  symbol?: string
  /** The market's total the holders split (deposits, borrows, collateral, loop TVL). */
  totalUsd: number | null | undefined
  priceUsd?: number | null
  maxLeverage?: number
}) {
  const sandbox = useIsSandbox()
  const holders = useMemo(
    () =>
      sandbox && totalUsd
        ? sandboxTopHolders({
            slug: `${scope}:${slug}`,
            totalUsd,
            priceUsd: priceUsd ?? undefined,
            nowSeconds: nowSeconds(),
            ...(scope === "loop" && maxLeverage ? { leverage: { max: maxLeverage } } : {}),
          })
        : [],
    [maxLeverage, priceUsd, sandbox, scope, slug, totalUsd],
  )
  // Chain modes: per-address positions are not indexed yet, so the section is omitted rather
  // than shown empty.
  if (!sandbox) return null
  return <TopHoldersSection variant={VARIANT[scope]} holders={holders} symbol={priceUsd ? symbol : undefined} />
}
