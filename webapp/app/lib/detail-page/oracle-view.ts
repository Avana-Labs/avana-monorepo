import type { OracleConfiguration, OracleFeed } from "@/app/components/detail-page/oracle-configuration"
import type { OracleConfig, OracleSourceView } from "@/app/lib/detail-page/use-oracle-config"
import { feedFor } from "@/app/lib/sandbox-mode/oracle"
import { lpUnitValueUsd } from "./lp-unit-value"

/**
 * A chain mode's Oracle Configuration from what its deployment indexes (`oracle.config`): the contract the protocol
 * reads (LPOracle, or the reserve's AaveOracle), and each feed's address, pair (the feed's own `description`),
 * heartbeat (the release manifest) and latest round, with links on the network's explorer. Chainlink's deviation
 * threshold is not on chain and the index does not return a feed's decimals: both show "—".
 */

/** A row of the page's contract addresses (services/convex `contractAddresses`). */
export type ContractRow = { salt?: string; label?: string; address?: string; href?: string }

const sameAddress = (a: string | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase())

/** A contract's page on the explorer at `explorerBase`; null without an explorer (a local chain) or an address. */
export function explorerAddressUrl(explorerBase: string | null | undefined, address: string | null | undefined): string | null {
  if (!explorerBase || !address) return null
  return `${explorerBase.replace(/\/+$/, "")}/address/${address}`
}

export function feedPair(description: string | null | undefined): string | null {
  const match = description?.match(/^\s*([^\s/]+)\s*\/\s*([^\s/]+)/)
  return match ? `${match[1]} / ${match[2]}` : null
}

function chainFeed(source: OracleSourceView, token: string, explorerBase: string | null): OracleFeed {
  return {
    pair: feedPair(source.description) ?? `${token} / USD`,
    provider: source.provider ?? (source.updatedAt == null ? "Fixed price" : "Price feed"),
    // A fixed source answers no rounds (the sampler stores no round time for it).
    source: source.provider === "Fixed price" || (source.provider == null && source.updatedAt == null) ? "fixed" : "feed",
    priceUsd: source.priceUsd,
    token,
    address: source.priceSource,
    href: explorerAddressUrl(explorerBase, source.priceSource),
    heartbeatSeconds: source.heartbeatSeconds,
    deviationBps: null,
    decimals: null,
    updatedAt: source.updatedAt != null ? Math.floor(source.updatedAt / 1000) : null,
  }
}

/** One row per feed: both tokens of a WBTC / cbBTC pool read the same BTC / USD feed, listed once. */
function uniqueFeeds(feeds: OracleFeed[]): OracleFeed[] {
  const seen = new Set<string>()
  return feeds.filter((feed) => {
    const key = feed.address ? feed.address.toLowerCase() : `${feed.pair}:${feed.priceUsd ?? ""}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function chainOracleConfiguration({
  config,
  lp,
  symbol,
  pairSymbol,
  price,
  lpPrice,
  tokenPrice,
  rows,
  explorerBase,
}: {
  /** `oracle.config`: undefined while loading, null when the page is not indexed yet. */
  config: OracleConfig | null | undefined
  lp: boolean
  symbol: string
  pairSymbol?: string
  price: number | null
  lpPrice: number | null
  /** A token's market price by symbol: values one vault token from what it holds when the index gives its unit. */
  tokenPrice?: (symbol: string) => number | null | undefined
  /** The page's contract rows (the About card's); its oracle row names the contract until the index answers. */
  rows: readonly ContractRow[] | undefined
  explorerBase: string | null
}): OracleConfiguration {
  const sourceAddress = config
    ? config.kind === "lp"
      ? config.lpOracle
      : config.aaveOracle
    : rows?.find((row) => row.salt === "oracleRouter")?.address
  // The About card's row of the same contract links it as that card does; any other address links on the explorer.
  const row = rows?.find((entry) => sameAddress(entry.address, sourceAddress))
  const feeds =
    config?.kind === "lp"
      ? uniqueFeeds(config.tokens.map((token) => chainFeed(token, token.symbol ?? "?", explorerBase)))
      : config?.kind === "asset"
        ? [chainFeed(config, symbol, explorerBase)]
        : []
  const lpOraclePrice = config?.kind === "lp" ? config.priceUsd : null
  const unit = config?.kind === "lp" ? config.unit : undefined
  const unitPrice = (token: string | undefined) => {
    const tokenSymbol = config?.kind === "lp" ? config.tokens.find((leg) => sameAddress(leg.token, token))?.symbol : null
    return tokenSymbol && tokenPrice ? tokenPrice(tokenSymbol) : null
  }
  const unitValue = unit ? lpUnitValueUsd(unit, unitPrice(unit.tokens[0]) ?? 0, unitPrice(unit.tokens[1]) ?? 0) : null
  // The market price beside it is the live token price the page shows (for an LP, the fair value of one vault token from the two token prices), in the same unit as the oracle price.
  const marketPriceUsd = lp
    ? lpOraclePrice != null
      ? (unitValue ?? lpPrice)
      : null
    : config?.kind === "asset" && config.priceUsd != null
      ? price
      : null
  const governed = config?.governedBy ?? null
  const adminAddress = governed ? (governed.holder ?? governed.accessManager) : null
  const aaveOracle = config?.aaveOracle ?? null
  return {
    createdHref: explorerAddressUrl(explorerBase, sourceAddress),
    sourceHref: aaveOracle && explorerBase ? `${explorerAddressUrl(explorerBase, aaveOracle)}#events` : null,
    admin: governed
      ? {
          label: governed.holder ? "Aave governance" : "Access manager",
          address: adminAddress,
          href: explorerAddressUrl(explorerBase, adminAddress),
        }
      : null,
    kind: lp ? "lp" : "asset",
    // While the index loads an LP is already named as its oracle prices it, so the unit under the price does not change on load.
    symbol: lp && (lpOraclePrice != null || (config === undefined && pairSymbol)) ? `${symbol} / ${pairSymbol ?? "?"} LP` : symbol,
    oraclePriceUsd: lpOraclePrice ?? (config?.kind === "asset" ? config.priceUsd : null) ?? price,
    oracleUpdatedAt: config?.updatedAt != null ? Math.floor(config.updatedAt / 1000) : null,
    heartbeatSeconds: config?.heartbeatSeconds ?? null,
    marketPriceUsd: marketPriceUsd != null && marketPriceUsd > 0 ? marketPriceUsd : null,
    oracleContract: sourceAddress
      ? { address: sourceAddress, href: row?.href || explorerAddressUrl(explorerBase, sourceAddress) }
      : null,
    // Until the index answers, the page's tokens name the feeds (pair and provider only, never another network's).
    feeds: feeds.length ? feeds : lp && pairSymbol ? [feedFor(symbol), feedFor(pairSymbol)] : [feedFor(symbol)],
  }
}
