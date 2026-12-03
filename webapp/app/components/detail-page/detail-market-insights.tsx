"use client"

import { useMemo } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useIsSandbox, useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { useOracleConfig, type OracleScope } from "@/app/lib/detail-page/use-oracle-config"
import { useTopHolders } from "@/app/lib/detail-page/use-top-holders"
import { useChainNowMs } from "@/app/lib/network-mode/chain-clock"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { feedFor, sandboxOracleConfiguration } from "@/app/lib/sandbox-mode/oracle"
import { sandboxTopHolders } from "@/app/lib/sandbox-mode/top-holders"
import { OracleConfigurationSection, type OracleConfiguration } from "./oracle-configuration"
import { TopHoldersSection, type TopHoldersVariant } from "./top-holders"

/**
 * The Oracle Configuration and top-holders sections of a detail page, with their data: the
 * Sandbox simulates both from the market's figures; a chain mode reads what its deployment
 * indexes (`oracle.config`, `holders.top`). Each page mounts them with one line.
 */

type Scope = "lend" | "asset" | "pool" | "loop"

const nowSeconds = () => Math.floor(Date.now() / 1000)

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

/** The Convex scope of a page (oracle and holders queries share it). */
const CHAIN_SCOPE: Record<Scope, OracleScope> = { lend: "lend", asset: "borrowAsset", pool: "borrowPool", loop: "loop" }

/** The chain id of the tab's chain mode; undefined in Sandbox. */
function useChainId(): number | undefined {
  const mode = useNetworkMode()
  return mode && mode !== "sandbox" ? networkModeFor(mode).chainId : undefined
}

const sameAddress = (a: string | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase())

type DetailOracleProps = Parameters<typeof OracleSection>[0]
type DetailTopHoldersProps = Parameters<typeof TopHolders>[0]

// Both read services/convex; a guest page tree has no Convex provider above them, so each mounts
// the shared one (a no-op when an ancestor already provides it).
export function DetailOracle(props: DetailOracleProps) {
  return (
    <SiweConvexProvider>
      <OracleSection {...props} />
    </SiweConvexProvider>
  )
}

export function DetailTopHolders(props: DetailTopHoldersProps) {
  return (
    <SiweConvexProvider>
      <TopHolders {...props} />
    </SiweConvexProvider>
  )
}

function OracleSection({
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
  const chainId = useChainId()
  const priceFor = useCanonicalPriceFor()
  const nowMs = useChainNowMs()
  const lp = scope === "pool" || scope === "loop"
  const rows = useChainOracleRows(scope, slug, !sandbox)
  const query = { chainId: sandbox ? undefined : chainId, scope: CHAIN_SCOPE[scope], slug }
  const config = useOracleConfig(query)
  const oracle = useMemo<OracleConfiguration | null>(() => {
    const price = priceUsd ?? priceFor(symbol) ?? null
    // LP collateral is priced per vault token, as LPOracle answers on a chain: the fair value of one
    // unit of liquidity from the two token prices (2·√(p0·p1)).
    const pairPrice = lp && pairSymbol ? priceFor(pairSymbol) : null
    const lpPrice = price != null && price > 0 && pairPrice != null && pairPrice > 0 ? 2 * Math.sqrt(price * pairPrice) : null
    if (sandbox) {
      if (!(price != null && price > 0)) return null
      return sandboxOracleConfiguration({
        slug: `${scope}:${slug}`,
        symbol,
        pairSymbol,
        priceUsd: lpPrice ?? price,
        ...(lpPrice != null ? { unitLabel: `${symbol} / ${pairSymbol} LP` } : {}),
        lp,
        nowSeconds: nowSeconds(),
      })
    }
    const sourceAddress = config ? (config.kind === "lp" ? config.lpOracle : config.aaveOracle) : oracleRowOf(rows)?.address
    // The about card's oracle slot links the same contract on the chain's explorer.
    const row = rows?.find((entry) => sameAddress(entry.address, sourceAddress)) ?? oracleRowOf(rows)
    const feeds =
      config?.kind === "lp"
        ? config.tokens.map((token) => ({
            pair: `${token.symbol ?? "?"} / USD`,
            provider: token.provider ?? (token.updatedAt == null ? "Fixed price" : "Price feed"),
          }))
        : config?.kind === "asset"
          ? [{ pair: `${symbol} / USD`, provider: config.provider ?? (config.updatedAt == null ? "Fixed price" : "Price feed") }]
          : []
    // An LP's price is the LPOracle's answer for one vault token; an asset's, its feed's answer.
    const lpOraclePrice = config?.kind === "lp" ? config.priceUsd : null
    // The market price beside it is the live token price the page shows (for an LP, the fair value of one vault token
    // from the two token prices), in the same unit as the oracle price.
    // Shown only next to a price the oracle itself answered.
    const marketPriceUsd = lp
      ? lpOraclePrice != null
        ? lpPrice
        : null
      : config?.kind === "asset" && config.priceUsd != null
        ? price
        : null
    return {
      kind: lp ? "lp" : "asset",
      symbol: lp && lpOraclePrice != null ? `${symbol} / ${pairSymbol ?? "?"} LP` : symbol,
      oraclePriceUsd: lpOraclePrice ?? (config?.kind === "asset" ? config.priceUsd : null) ?? price,
      oracleUpdatedAt: config?.updatedAt != null ? Math.floor(config.updatedAt / 1000) : null,
      // The feed's own heartbeat from the release manifest (Sepolia's ETH/USD is 1 h); the panel falls back to a day.
      heartbeatSeconds: config?.heartbeatSeconds ?? null,
      marketPriceUsd: marketPriceUsd != null && marketPriceUsd > 0 ? marketPriceUsd : null,
      oracleContract: sourceAddress ? { address: sourceAddress, href: row?.href || null } : null,
      feeds: feeds.length ? feeds : lp && pairSymbol ? [feedFor(symbol), feedFor(pairSymbol)] : [feedFor(symbol)],
    }
  }, [config, lp, pairSymbol, priceFor, priceUsd, rows, sandbox, scope, slug, symbol])
  if (!oracle) return null
  // The feed's round time is a block time: its age runs on the chain's clock.
  return <OracleConfigurationSection oracle={oracle} nowMs={nowMs} />
}

const VARIANT: Record<Scope, TopHoldersVariant> = {
  lend: "depositors",
  asset: "borrowers",
  pool: "collateral",
  loop: "loopers",
}

/** Holders a chain page lists (the pager shows them ten at a time). */
const CHAIN_HOLDER_LIMIT = 100

function TopHolders({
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
  const chainId = useChainId()
  const nowMs = useChainNowMs()
  const priceFor = useCanonicalPriceFor()
  // Deposits and borrows are token positions: the Sandbox lists them in the token at its live price, as a chain does.
  const tokenPrice = priceUsd ?? (symbol && (scope === "lend" || scope === "asset") ? priceFor(symbol) : undefined)
  const chain = useTopHolders({
    chainId: sandbox ? undefined : chainId,
    scope: CHAIN_SCOPE[scope],
    slug,
    limit: CHAIN_HOLDER_LIMIT,
  })
  const holders = useMemo(() => {
    if (!sandbox) {
      return (chain?.rows ?? []).map((row) => ({
        address: row.address,
        amount: Number(row.amount),
        valueUsd: row.amountUsd,
        lastActivityAt: Math.floor(row.lastActivityAt / 1000),
        ...(row.leverage != null ? { leverage: row.leverage } : {}),
      }))
    }
    return totalUsd
      ? sandboxTopHolders({
          slug: `${scope}:${slug}`,
          totalUsd,
          priceUsd: tokenPrice ?? undefined,
          nowSeconds: nowSeconds(),
          ...(scope === "loop" && maxLeverage ? { leverage: { max: maxLeverage } } : {}),
        })
      : []
  }, [chain, maxLeverage, tokenPrice, sandbox, scope, slug, totalUsd])
  // Chain modes: hidden while loading and when the page has no indexed scope.
  if (!sandbox && !chain) return null
  const tokenAmounts = sandbox ? Boolean(tokenPrice) : scope === "lend" || scope === "asset"
  // Shares are of the market's whole total, the figure the page shows (Total Deposits, borrows, collateral, loop
  // TVL), not of the listed holders: the ledger lists the Spoke's own accounts only, and the market can hold more.
  const pageTotal = totalUsd != null && Number.isFinite(totalUsd) && totalUsd > 0 ? totalUsd : null
  const chainTotal = chain?.totalUsd ?? null
  const shareTotal = pageTotal != null ? Math.max(pageTotal, chainTotal ?? 0) : (chainTotal ?? undefined)
  return (
    <TopHoldersSection
      // Last activity is a block time: its age runs on the chain's clock.
      nowMs={nowMs}
      variant={VARIANT[scope]}
      holders={holders}
      symbol={tokenAmounts ? symbol : undefined}
      totalUsd={sandbox ? undefined : shareTotal}
    />
  )
}
