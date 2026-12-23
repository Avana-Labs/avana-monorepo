import type { OracleConfiguration, OracleFeed } from "@/app/components/detail-page/oracle-configuration"
import { chainExplorerBase } from "@/app/lib/activity/explorer"

/**
 * Sandbox: a market's oracle as the contracts would serve it (LPOracle over Aave V4's oracle for LP
 * collateral, Aave V4's oracle for an asset) at the price the Sandbox shows. Deterministic per slug;
 * the latest update follows the clock. The feeds are the mainnet Chainlink feeds the repo records (below), with the
 * mainnet explorer's links; a token without a recorded feed shows its pair only. No oracle contract is named: the
 * Sandbox's contract rows are synthetic, so it shows none rather than an invented address.
 */

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** A deterministic pseudo-random sequence in [0, 1) for a seed. */
function sequence(seed: number) {
  let state = seed || 1
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) >>> 0
    state = Math.imul(state ^ (state >>> 13), 3266489917) >>> 0
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296
  }
}

const STABLES = new Set(["USDC", "USDT", "DAI", "GHO", "USDG", "FRXUSD", "RLUSD", "EURC", "CRVUSD", "USDE", "PYUSD", "LUSD"])

/** A mainnet Chainlink USD feed: its proxy address and what the repo records of it; null where it records nothing. */
export type MainnetFeed = {
  pair: string
  address: string
  heartbeatSeconds: number | null
  deviationBps: number | null
  decimals: number | null
}

/**
 * The mainnet Chainlink feeds the repo records, by the token they price. Addresses and heartbeats are the feeds of
 * contracts/test/fork/ChainlinkFeeds.fork.t.sol (TEST-117, which asserts 8 decimals for each) and Base's USDT / USD
 * from contracts/test/fork/ListedPoolPrices.fork.t.sol; deviation thresholds are the ones ListedPoolPrices names
 * (0.5% ETH / USD, 0.25% USDC / USD and USDT / USD on Ethereum; 0.15% ETH / USD, 0.3% USDT / USD on Base). A value
 * neither file gives is null. WETH reads the ETH / USD feed. sandbox-mode/__tests__/oracle.test.ts checks every
 * address and heartbeat against those files.
 */
export const MAINNET_FEEDS: Readonly<Record<"ethereum" | "base", Readonly<Record<string, MainnetFeed>>>> = {
  ethereum: {
    USDC: {
      pair: "USDC / USD",
      address: "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
      heartbeatSeconds: 86_400,
      deviationBps: 25,
      decimals: 8,
    },
    USDT: {
      pair: "USDT / USD",
      address: "0x3E7d1eAB13ad0104d2750B8863b489D65364e32D",
      heartbeatSeconds: 86_400,
      deviationBps: 25,
      decimals: 8,
    },
    DAI: {
      pair: "DAI / USD",
      address: "0xAed0c38402a5d19df6E4c03F4E2DceD6e29c1ee9",
      heartbeatSeconds: 3_600,
      deviationBps: null,
      decimals: 8,
    },
    ETH: {
      pair: "ETH / USD",
      address: "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419",
      heartbeatSeconds: 3_600,
      deviationBps: 50,
      decimals: 8,
    },
  },
  base: {
    USDC: {
      pair: "USDC / USD",
      address: "0x7e860098F58bBFC8648a4311b374B1D669a2bc6B",
      heartbeatSeconds: 86_400,
      deviationBps: null,
      decimals: 8,
    },
    USDT: {
      pair: "USDT / USD",
      address: "0xf19d560eB8d2ADf07BD6D13ed03e1D11215721F9",
      heartbeatSeconds: null,
      deviationBps: 30,
      decimals: null,
    },
    ETH: {
      pair: "ETH / USD",
      address: "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70",
      heartbeatSeconds: 1_200,
      deviationBps: 15,
      decimals: 8,
    },
  },
}

/**
 * Ethereum's Chainlink BTC feeds, which the fork tests do not list: each proxy's `description()` and `decimals()` read
 * on mainnet (7 Dec 2026), and its heartbeat and deviation from Chainlink's feed directory
 * (reference-data-directory feeds-mainnet.json). WBTC reads BTC / USD, the leg Aave's WBTC price source ends on
 * (C34, Josue 7 Dec 2026: the WBTC row links its feed like USDC / USD).
 */
export const DIRECTORY_FEEDS: Readonly<Record<string, MainnetFeed>> = {
  BTC: {
    pair: "BTC / USD",
    address: "0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c",
    heartbeatSeconds: 3_600,
    deviationBps: 50,
    decimals: 8,
  },
  CBBTC: {
    pair: "cbBTC / USD",
    address: "0x2665701293fCbEB223D11A08D826563EDcCE423A",
    heartbeatSeconds: 86_400,
    deviationBps: 200,
    decimals: 8,
  },
}

/** The recorded feed of a token on a mainnet: the fork tests' first, then Ethereum's directory feeds. */
function recordedFeed(key: "ethereum" | "base", upper: string): MainnetFeed | undefined {
  const token = upper === "WETH" ? "ETH" : upper === "WBTC" ? "BTC" : upper
  return MAINNET_FEEDS[key][token] ?? (key === "ethereum" ? DIRECTORY_FEEDS[token] : undefined)
}

/** The mainnet a Sandbox market mirrors, from its chain label: Ethereum (also when none is given) or Base. */
function mainnetOf(chain: string | null | undefined): { key: "ethereum" | "base"; chainId: number } | null {
  const label = chain?.trim().toLowerCase() ?? ""
  if (label === "" || label === "ethereum") return { key: "ethereum", chainId: 1 }
  if (label === "base") return { key: "base", chainId: 8453 }
  return null
}

/** The feed Aave's oracle reads for a token (GHO is priced at a fixed $1): its pair and provider only. */
export function feedFor(symbol: string): OracleFeed {
  return symbol.toUpperCase() === "GHO"
    ? { pair: "GHO / USD", provider: "Fixed $1 price", token: symbol, source: "fixed" }
    : { pair: `${symbol} / USD`, provider: "Chainlink", token: symbol }
}

/**
 * The feed a Sandbox market's token mirrors on its mainnet: the recorded Chainlink feed with its explorer link, or the
 * pair alone when the repo records none for the token on that chain.
 */
export function mainnetFeedFor(symbol: string, chain?: string | null, priceUsd: number | null = null): OracleFeed {
  const upper = symbol.toUpperCase()
  // GHO: Aave's fixed GHO price source (contracts/script/deploy/local/FixedPriceSource.sol is its test-network stand-in).
  if (upper === "GHO") return { pair: "GHO / USD", provider: "Aave", token: symbol, source: "fixed", priceUsd: 1 }
  const mainnet = mainnetOf(chain)
  const feed = mainnet ? recordedFeed(mainnet.key, upper) : undefined
  // No feed recorded for the token: the Sandbox prices it from its own market price, and says so in the cadence
  // column ("Not on chain"); the provider is Avana (C34: no "Sandbox" in the name).
  if (!mainnet || !feed) return { pair: `${symbol} / USD`, provider: "Avana", token: symbol, source: "sandbox", priceUsd }
  const plain: OracleFeed = { pair: feed.pair, provider: "Chainlink", token: symbol, source: "feed", priceUsd }
  const explorer = chainExplorerBase(mainnet.chainId, undefined)
  return {
    ...plain,
    pair: feed.pair,
    address: feed.address,
    href: explorer ? `${explorer}/address/${feed.address}` : null,
    heartbeatSeconds: feed.heartbeatSeconds,
    deviationBps: feed.deviationBps,
    decimals: feed.decimals,
    updatedAt: null,
  }
}

export function sandboxOracleConfiguration({
  slug,
  symbol,
  pairSymbol,
  priceUsd,
  unitLabel,
  lp = false,
  nowSeconds,
  chain,
  feedPrices = [null, null],
}: {
  slug: string
  symbol: string
  /** LP collateral: the pair's other token. */
  pairSymbol?: string
  /** The shown price: one token, or one LP vault token when `unitLabel` names it. */
  priceUsd: number
  /** What one unit of `priceUsd` is (an LP pair's vault token); defaults to `symbol`. */
  unitLabel?: string
  lp?: boolean
  nowSeconds: number
  /** The market's chain label ("Ethereum", "Base"): the mainnet whose feeds it mirrors. */
  chain?: string | null
  /** The Sandbox prices of the feeds' tokens (symbol, then pairSymbol): each feed row's latest price. */
  feedPrices?: readonly [number | null, number | null]
}): OracleConfiguration {
  const seed = hash(`${slug}:${symbol}`)
  const next = sequence(seed)
  const stable = STABLES.has(symbol.toUpperCase()) && (!pairSymbol || STABLES.has(pairSymbol.toUpperCase()))
  // The simulated oracle is kept current: its last update lands 15 s to 2 min before the clock.
  const updatedAt = nowSeconds - (15 + Math.floor(next() * 105))
  // The spot price sits a fraction of a percent from the oracle's (stables closer).
  const jitter = 1 + (next() - 0.5) * (stable ? 0.0008 : 0.004)
  const feeds =
    lp && pairSymbol
      ? [mainnetFeedFor(symbol, chain, feedPrices[0]), mainnetFeedFor(pairSymbol, chain, feedPrices[1])]
      : [mainnetFeedFor(symbol, chain, feedPrices[0])]
  // A token on a fixed price source (GHO at $1) is priced at that source's answer, the price Aave uses: the page's
  // $0.998825 is its market price beside it, not the oracle's (22 Dec QA: "Fixed 1:1" under a $0.998825 oracle price).
  const fixed = !lp && feeds[0]?.source === "fixed" && feeds[0].priceUsd != null ? feeds[0].priceUsd : null
  return {
    kind: lp ? "lp" : "asset",
    symbol: unitLabel ?? symbol,
    oraclePriceUsd: fixed ?? priceUsd,
    oracleUpdatedAt: updatedAt,
    marketPriceUsd: fixed != null ? priceUsd : priceUsd * jitter,
    oracleContract: null,
    sandbox: true,
    feeds,
  }
}
