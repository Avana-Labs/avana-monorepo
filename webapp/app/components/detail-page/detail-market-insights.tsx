"use client"

import { useMemo } from "react"
import { api } from "@/convex/_generated/api"
import { useIsSandbox, useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { useOracleConfig, type OracleScope } from "@/app/lib/detail-page/use-oracle-config"
import { useTopHolders } from "@/app/lib/detail-page/use-top-holders"
import { mergeSameWalletRows } from "@/app/lib/detail-page/merge-holder-rows"
import { useChainNowMs } from "@/app/lib/network-mode/chain-clock"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
import { chainOracleConfiguration, type ContractRow } from "@/app/lib/detail-page/oracle-view"
import { mainnetFeedFor, sandboxOracleConfiguration } from "@/app/lib/sandbox-mode/oracle"
import { sandboxTopHolders } from "@/app/lib/sandbox-mode/top-holders"
import { OracleConfigurationSection, type OracleConfiguration } from "./oracle-configuration"
import { useUmbrellaMarkets } from "@/app/components/hot-markets/use-umbrella-markets"
import { TopHoldersSection, type TopHolder, type TopHoldersVariant } from "./top-holders"
import { umbrellaHolder } from "./umbrella-hub-supply"

/** The Oracle Configuration and top-holders sections of a detail page, with their data: the Sandbox simulates both from the market's figures; a chain mode reads what its deployment indexes (`oracle.config`, `holders.top`). */

type Scope = "lend" | "asset" | "pool" | "loop"

const nowSeconds = () => Math.floor(Date.now() / 1000)

// From the CDN alone, like the oracle and the holders below (edge-queries.ts EDGE_ONLY_READS): no subscription per tab.
function useChainOracleRows(scope: Scope, slug: string, enabled: boolean) {
  const lend = useFastQuery(api.contractAddresses.listLendAddresses, enabled && scope === "lend" ? { marketSlug: slug } : "skip")
  const asset = useFastQuery(api.contractAddresses.listAssetAddresses, enabled && scope === "asset" ? { assetSlug: slug } : "skip")
  const pool = useFastQuery(
    api.contractAddresses.listPoolAddresses,
    enabled && (scope === "pool" || scope === "loop") ? { poolSlug: slug } : "skip",
  )
  return (lend ?? asset ?? pool) as readonly ContractRow[] | undefined
}

/** The Convex scope of a page (oracle and holders queries share it). */
const CHAIN_SCOPE: Record<Scope, OracleScope> = { lend: "lend", asset: "borrowAsset", pool: "borrowPool", loop: "loop" }

function useChainId(): number | undefined {
  const mode = useNetworkMode()
  return mode && mode !== "sandbox" ? networkModeFor(mode).chainId : undefined
}

type DetailOracleProps = Parameters<typeof OracleSection>[0]
type DetailTopHoldersProps = Parameters<typeof TopHolders>[0]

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
  chain,
  loanSymbol,
}: {
  scope: Scope
  slug: string
  symbol: string
  pairSymbol?: string
  priceUsd: number | null | undefined
  chain?: string
  loanSymbol?: string
}) {
  const sandbox = useIsSandbox()
  const chainId = useChainId()
  const priceFor = useCanonicalPriceFor()
  const nowMs = useChainNowMs()
  const explorerBase = useActiveChainExplorerBase()
  const lp = scope === "pool" || scope === "loop"
  const rows = useChainOracleRows(scope, slug, !sandbox)
  const query = { chainId: sandbox ? undefined : chainId, scope: CHAIN_SCOPE[scope], slug }
  const config = useOracleConfig(query)
  const loading = !sandbox && query.chainId !== undefined && Boolean(slug) && config === undefined
  const oracle = useMemo<OracleConfiguration | null>(() => {
    const price = priceUsd ?? priceFor(symbol) ?? null
    // LP collateral is priced per vault token, as LPOracle answers on a chain: the fair value of one unit of liquidity from the two token prices (2·√(p0·p1)).
    const pairPrice = lp && pairSymbol ? priceFor(pairSymbol) : null
    const lpPrice = price != null && price > 0 && pairPrice != null && pairPrice > 0 ? 2 * Math.sqrt(price * pairPrice) : null
    const role: OracleConfiguration["role"] = lp
      ? { kind: "collateral", asset: pairSymbol ? `${symbol} / ${pairSymbol} LP` : symbol }
      : { kind: scope === "lend" ? "supply" : "loan", asset: symbol }
    if (sandbox) {
      if (!(price != null && price > 0)) return null
      const sandboxOracle = sandboxOracleConfiguration({
        slug: `${scope}:${slug}`,
        symbol,
        pairSymbol,
        priceUsd: lpPrice ?? price,
        ...(lpPrice != null ? { unitLabel: `${symbol} / ${pairSymbol} LP` } : {}),
        lp,
        nowSeconds: nowSeconds(),
        chain,
        feedPrices: [price, pairPrice ?? null],
      })
      const loanPrice = loanSymbol ? priceFor(loanSymbol) : null
      return {
        ...sandboxOracle,
        role,
        ...(loanSymbol ? { loan: { asset: loanSymbol, feeds: [mainnetFeedFor(loanSymbol, chain, loanPrice ?? null)] } } : {}),
      }
    }
    return { ...chainOracleConfiguration({ config, lp, symbol, pairSymbol, price, lpPrice, tokenPrice: priceFor, rows, explorerBase }), role }
  }, [chain, config, loanSymbol, explorerBase, lp, pairSymbol, priceFor, priceUsd, rows, sandbox, scope, slug, symbol])
  if (!oracle) return null
  // The feed's round time is a block time: its age runs on the chain's clock.
  return <OracleConfigurationSection oracle={oracle} nowMs={nowMs} loading={loading} />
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
  symbol?: string
  totalUsd: number | null | undefined
  priceUsd?: number | null
  maxLeverage?: number
}) {
  const sandbox = useIsSandbox()
  const chainId = useChainId()
  const nowMs = useChainNowMs()
  const priceFor = useCanonicalPriceFor()
  const tokenPrice = priceUsd ?? (symbol && (scope === "lend" || scope === "asset") ? priceFor(symbol) : undefined)
  const chain = useTopHolders({
    chainId: sandbox ? undefined : chainId,
    scope: CHAIN_SCOPE[scope],
    slug,
    limit: CHAIN_HOLDER_LIMIT,
  })
  const split = useFastQuery(api.hubAssets.allocationBySlug, !sandbox && scope === "lend" && slug ? { slug } : "skip")
  const { markets: umbrellaMarkets } = useUmbrellaMarkets()
  const holders = useMemo<TopHolder[]>(() => {
    if (!sandbox) {
      const listed = mergeSameWalletRows(chain?.rows ?? []).map((row) => ({
        address: row.address,
        amount: Number(row.amount),
        valueUsd: row.amountUsd,
        lastActivityAt: Math.floor(row.lastActivityAt / 1000),
        ...(row.leverage != null ? { leverage: row.leverage } : {}),
      }))
      const umbrella =
        chain && listed.length > 0
          ? umbrellaHolder({
              slices: split?.slices,
              markets: umbrellaMarkets,
              decimals: chain.decimals,
              priceUsd: Number(chain.totalAmount) > 0 ? chain.totalUsd / Number(chain.totalAmount) : tokenPrice,
            })
          : null
      return umbrella ? [...listed, umbrella] : listed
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
  }, [chain, maxLeverage, tokenPrice, sandbox, scope, slug, split, totalUsd, umbrellaMarkets])
  if (!sandbox && !chain) return null
  const tokenAmounts = sandbox ? Boolean(tokenPrice) : scope === "lend" || scope === "asset"
  const pageTotal = totalUsd != null && Number.isFinite(totalUsd) && totalUsd > 0 ? totalUsd : null
  const chainTotal = chain?.totalUsd ?? null
  const shareTotal = pageTotal != null ? Math.max(pageTotal, chainTotal ?? 0) : (chainTotal ?? undefined)
  return (
    <TopHoldersSection
      nowMs={nowMs}
      variant={VARIANT[scope]}
      holders={holders}
      symbol={tokenAmounts ? symbol : undefined}
      totalUsd={sandbox ? undefined : shareTotal}
    />
  )
}
