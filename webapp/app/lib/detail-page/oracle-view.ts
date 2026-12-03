import type { OracleConfiguration, OracleFeed } from "@/app/components/detail-page/oracle-configuration"
import type { OracleConfig, OracleSourceView } from "@/app/lib/detail-page/use-oracle-config"
import { feedFor } from "@/app/lib/sandbox-mode/oracle"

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

/** The pair a feed's `description` names ("ETH / USD", "WETH / USD primary" → "WETH / USD"); null when it names none. */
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

export function chainOracleConfiguration({
  config,
  lp,
  symbol,
  pairSymbol,
  price,
  lpPrice,
  rows,
  explorerBase,
}: {
  /** `oracle.config`: undefined while loading, null when the page is not indexed yet. */
  config: OracleConfig | null | undefined
  lp: boolean
  symbol: string
  pairSymbol?: string
  /** The token price the page shows. */
  price: number | null
  /** LP collateral: the fair value of one vault token from the two token prices. */
  lpPrice: number | null
  /** The page's contract rows (the About card's); its oracle row names the contract until the index answers. */
  rows: readonly ContractRow[] | undefined
  /** The network's explorer, e.g. https://sepolia.etherscan.io; null on a chain without one. */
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
      ? config.tokens.map((token) => chainFeed(token, token.symbol ?? "?", explorerBase))
      : config?.kind === "asset"
        ? [chainFeed(config, symbol, explorerBase)]
        : []
  // An LP's price is the LPOracle's answer for one vault token; an asset's, its feed's answer.
  const lpOraclePrice = config?.kind === "lp" ? config.priceUsd : null
  // The market price beside it is the live token price the page shows (for an LP, the fair value of one vault token
  // from the two token prices), in the same unit as the oracle price. Shown only next to a price the oracle answered.
  const marketPriceUsd = lp
    ? lpOraclePrice != null
      ? lpPrice
      : null
    : config?.kind === "asset" && config.priceUsd != null
      ? price
      : null
  // Who can change the price source: the holder of the Spoke's price-source role (the manifest's Aave governance
  // executor when it holds it), else the Spoke's AccessManager that grants the role.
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
    symbol: lp && lpOraclePrice != null ? `${symbol} / ${pairSymbol ?? "?"} LP` : symbol,
    oraclePriceUsd: lpOraclePrice ?? (config?.kind === "asset" ? config.priceUsd : null) ?? price,
    oracleUpdatedAt: config?.updatedAt != null ? Math.floor(config.updatedAt / 1000) : null,
    // The feed's own heartbeat from the release manifest (Sepolia's ETH/USD is 1 h); the panel falls back to a day.
    heartbeatSeconds: config?.heartbeatSeconds ?? null,
    marketPriceUsd: marketPriceUsd != null && marketPriceUsd > 0 ? marketPriceUsd : null,
    oracleContract: sourceAddress
      ? { address: sourceAddress, href: row?.href || explorerAddressUrl(explorerBase, sourceAddress) }
      : null,
    // Until the index answers, the page's tokens name the feeds (pair and provider only, never another network's).
    feeds: feeds.length ? feeds : lp && pairSymbol ? [feedFor(symbol), feedFor(pairSymbol)] : [feedFor(symbol)],
  }
}
