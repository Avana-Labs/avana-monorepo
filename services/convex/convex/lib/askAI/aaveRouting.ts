// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { namesAaveProtocol } from "./symbols"
import { aaveChainsNamed, type AaveChain } from "./aaveMcp"

export const AAVE_MODEL_TOOLS = [
  "get_apy_history",
  "get_reserve_details",
  "get_emode_categories",
  "get_aave_guide",
  "read_aave_positions",
  "get_user_rewards",
  "read_aave_preview",
  "search_governance_proposals",
  "get_governance_proposal",
  "get_proposal_votes",
  "get_hubs",
  "get_chains",
] as const
export type AaveModelTool = (typeof AAVE_MODEL_TOOLS)[number]

/** Select before looking at any external content. Bare names never trigger reads. */
export function routeAaveTool(prompt: string): AaveModelTool | undefined {
  if (!namesAaveProtocol(prompt)) return undefined
  if (/\b(token price|price|prices|worth)\b/i.test(prompt)) return undefined
  if (CHAIN_COVERAGE_PATTERN.test(prompt)) return "get_chains"
  const personal = /\b(my|mine|me|i|our)\b/i.test(prompt)
  if (personal && /\b(simulate|preview|what if|cross.check)\b/i.test(prompt)) return "read_aave_preview"
  if (personal && /\b(rewards?|claimable|merit)\b/i.test(prompt)) return "get_user_rewards"
  // "Compare my ETH / GHO loop to holding ETH on Aave": the user's Avana position against Aave's market for the token,
  // never their Aave position ("holding" read as holdings, and Sandbox was told to connect a wallet, 23 Dec QA).
  if (comparesAvanaToAave(prompt)) return "get_reserve_details"
  if (
    personal &&
    /\b(positions?|summary|balances?|holdings?|portfolio|activity|history|health factor|debt|supply|borrow|versus|vs)\b/i.test(
      prompt,
    )
  )
    return "read_aave_positions"
  if (/\b(governance|proposals?|votes?|voting|quorum)\b/i.test(prompt)) {
    const hasId = /\bproposal\s*#?\s*\d+\b/i.test(prompt)
    if (hasId && /\b(votes?|voters?|tally)\b/i.test(prompt)) return "get_proposal_votes"
    return hasId ? "get_governance_proposal" : "search_governance_proposals"
  }
  if (
    /\b(apy|apr|rate|rates|yield|yields|supply|borrow)\b/i.test(prompt) &&
    /\b(history|historical|chart|graph|trend|over time|week|month|year|7d|30d)\b/i.test(prompt)
  )
    return "get_apy_history"
  if (
    /\b(hubs?|hub assets|spokes?|spoke assets|protocol history)\b/i.test(prompt) &&
    /\b(v4|liquidity|assets|history|show|list|caps?)\b/i.test(prompt)
  )
    return "get_hubs"
  if (/\b(e.?mode)\b/i.test(prompt) && /\b(categories|parameters|reserves|assets|list)\b/i.test(prompt))
    return "get_emode_categories"
  // Aave V4 risk-configuration vocabulary: a question naming any concrete
  // reserve parameter is a live parameter read, not an explanation. "What is the
  // Aave WETH LTV" names a reserve, so it asks for the value, not the concept.
  if (
    /\b(ltv|liquidation (?:threshold|bonus|penalty|fee|config)|close factor|caps?|supply cap|borrow cap|debt ceiling|reserve factor|risk premium|collateral risk|price source|interest rate (?:strategy|data|model)|kink|isolation mode|e-?mode|decimals|risk parameters|reserve details|reserve config|borrowable|frozen|paused|halted)\b/i.test(
      prompt,
    ) &&
    (!/\b(what is|explain|how does)\b/i.test(prompt) ||
      (!/\b(explain|how does)\b/i.test(prompt) && /\b(?:w?eth|w?btc|usdc|usdt|dai|gho|wsteth|cbbtc|link|usde|aave)\b.{0,30}\b(?:ltv|liquidation|caps?|reserve factor|e-?mode)\b/i.test(prompt.replace(/\baave\s+(?=\w+\s)/i, ""))))
  )
    return "get_reserve_details"
  if (/\b(apy|apr|rate|rates|yield|yields)\b/i.test(prompt) && !/\b(how|explain|work|works)\b/i.test(prompt))
    return undefined
  if (/\b(how|explain|what is|what are|guide|work|works|risks?)\b/i.test(prompt)) return "get_aave_guide"
  return undefined
}

/** "holding ETH on Aave", "supplying USDC to Aave": the token the question would keep on Aave instead. */
const HELD_ON_AAVE = /\b(?:holding|hold|supplying|supply|lending|lend|depositing|deposit|keeping|keep)\s+(?:my\s+|the\s+)?([a-z][a-z0-9.]{1,9})\s+(?:on|in|at|to|with)\s+aave\b/i

/** The user's own Avana position (a loop, LP, Earn deposit, loan or stake) set against keeping a token on Aave. */
export function comparesAvanaToAave(prompt: string): boolean {
  return (
    /\b(?:my|our)\b[^.?!]{0,40}\b(?:loops?|lps?|earn|deposits?|borrows?|loans?|stakes?|avana)\b/i.test(prompt) &&
    HELD_ON_AAVE.test(prompt)
  )
}

/**
 * Aave's chain list as its `get_chains` returned it (23 Dec 2026), the seed a question's chain is read from before the
 * turn's own live `get_chains` call; each Aave read then resolves the chain again from that live list
 * (lib/askAI/aaveTools.ts), so a chain Aave adds is found without a change here. Resolved from the prompt so the server
 * picks the market rather than the model guessing: a model asked about "Ethereum" sends it as `marketName`, which matches
 * no real label (AaveV3Ethereum, ...AaveV3EthereumLido).
 */
export const AAVE_SEED_CHAINS: readonly AaveChain[] = (
  [
    [1, "Ethereum", ["v3", "v4"]],
    [10, "OP Mainnet", ["v3"]],
    [56, "BNB", ["v3"]],
    [100, "Gnosis", ["v3"]],
    [137, "Polygon", ["v3"]],
    [143, "Monad", ["v3"]],
    [146, "Sonic", ["v3"]],
    [196, "X Layer", ["v3"]],
    [324, "zkSync Era", ["v3"]],
    [1088, "Metis", ["v3"]],
    [1868, "Soneium", ["v3"]],
    [4326, "MegaETH", ["v3"]],
    [5000, "Mantle", ["v3"]],
    [5042, "Arc", ["v4"]],
    [8453, "Base", ["v3", "v4"]],
    [9745, "Plasma", ["v3"]],
    [42161, "Arbitrum One", ["v3"]],
    [42220, "Celo", ["v3"]],
    [43114, "Avalanche", ["v3", "v4"]],
    [57073, "Ink", ["v3"]],
    [59144, "Linea", ["v3"]],
    [534352, "Scroll", ["v3"]],
  ] as const
).map(([chainId, name, versions]) => ({ chainId, name, versions: [...versions], served: true }))

/**
 * "Does Aave cover Ethereum Sepolia", "which chains is Aave on", "is Aave live on Monad": a question about where Aave's
 * data reaches, answered from its chain list.
 */
const CHAIN_COVERAGE_PATTERN =
  /\b(?:which|what|list|all)\b.{0,30}\b(?:chains?|networks?)\b|\b(?:cover(?:s|ed|age)?|supports?|supported|serves?|served|available|live|deployed|exist)\b.{0,50}\b(?:chains?|networks?|testnets?|sepolia|holesky)\b|\b(?:chains?|networks?)\b.{0,30}\b(?:cover(?:s|ed|age)?|supports?|supported|serves?|served|available)\b|\bis aave (?:on|live on|available on|deployed on|in)\b|\baave\b.{0,30}\bon (?:sepolia|testnets?)\b/i

// Upper-case words that read like tickers but are not reserve symbols. "AAVE"
// is excluded because every routed prompt names the protocol.
const AAVE_TICKER_NOISE = new Set([
  "AAVE",
  "APY",
  "APR",
  "LTV",
  "TVL",
  "USD",
  "DAO",
  "AIP",
  "MCP",
  "HF",
  "AND",
  "THE",
  "FOR",
  "ALL",
  "NEW",
  "API",
  "DEFI",
])

/** Lower-case words users type, mapped to Aave's reserve symbol casing.
 * "ethereum" is deliberately absent: there it names the chain, not the asset.
 */
const AAVE_SYMBOL_WORDS = new Map<string, string>([
  ["usdc", "USDC"],
  ["usdt", "USDT"],
  ["tether", "USDT"],
  ["dai", "DAI"],
  ["gho", "GHO"],
  ["weth", "WETH"],
  ["eth", "WETH"],
  ["ether", "WETH"],
  ["wbtc", "WBTC"],
  ["btc", "WBTC"],
  ["bitcoin", "WBTC"],
  ["cbbtc", "cbBTC"],
  ["tbtc", "tBTC"],
  ["lbtc", "LBTC"],
  ["wsteth", "wstETH"],
  ["steth", "wstETH"],
  ["reth", "rETH"],
  ["weeth", "weETH"],
  ["cbeth", "cbETH"],
  ["link", "LINK"],
  ["chainlink", "LINK"],
  ["uni", "UNI"],
  ["uniswap", "UNI"],
  ["crv", "CRV"],
  ["curve", "CRV"],
  ["crvusd", "crvUSD"],
  ["arb", "ARB"],
  ["op", "OP"],
  ["bal", "BAL"],
  ["gno", "GNO"],
  ["ldo", "LDO"],
  ["eurc", "EURC"],
  ["usde", "USDe"],
  ["susde", "sUSDe"],
  ["rlusd", "RLUSD"],
  ["frax", "FRAX"],
  ["frxusd", "frxUSD"],
  ["usdg", "USDG"],
  ["paxg", "PAXG"],
  ["pyusd", "PYUSD"],
  ["fdusd", "FDUSD"],
])

const AAVE_PROPOSAL_STATES = [
  "created",
  "active",
  "queued",
  "executed",
  "failed",
  "cancelled",
  "expired",
  "pending",
] as const

function aaveSymbol(prompt: string): string | undefined {
  const ticker = (prompt.match(/\b[A-Z][A-Z0-9]{1,7}\b/g) ?? []).find((word) => !AAVE_TICKER_NOISE.has(word))
  if (ticker) return ticker
  for (const word of prompt.toLowerCase().split(/[^a-z0-9]+/)) {
    const mapped = AAVE_SYMBOL_WORDS.get(word)
    if (mapped) return mapped
  }
  return undefined
}

const aaveChainId = (prompt: string) => aaveChainsNamed(prompt, AAVE_SEED_CHAINS)[0]?.chainId
const aaveVersion = (prompt: string) => (/\bv4\b/i.test(prompt) ? "v4" : /\bv3\b/i.test(prompt) ? "v3" : undefined)
const aaveSide = (prompt: string) => (/\bborrow/i.test(prompt) && !/\bsupply/i.test(prompt) ? "borrow" : "supply")

function aaveWindow(prompt: string) {
  if (/\b(?:year|1y|12\s*months?|annual)\b/i.test(prompt)) return "year"
  if (/\b(?:six\s*months?|6\s*months?|180d)\b/i.test(prompt)) return "sixMonths"
  if (/\b(?:month|30d|30\s*days?)\b/i.test(prompt)) return "month"
  if (/\b(?:day|24h|today|1d)\b/i.test(prompt)) return "day"
  return "week"
}

function aaveGuideTopic(prompt: string) {
  if (/\bhealth factor\b/i.test(prompt)) return "health-factor"
  if (/\brisks?\b/i.test(prompt)) return "risks"
  if (/\bgho\b/i.test(prompt)) return "gho"
  if (/\bgovernance\b/i.test(prompt)) return "governance"
  if (/\brewards?\b/i.test(prompt)) return "rewards"
  if (/\bpositions?\b/i.test(prompt)) return "positions"
  if (/\bprices?\b/i.test(prompt)) return "prices"
  if (/\bamounts?\b/i.test(prompt)) return "amounts"
  if (/\bv4\b/i.test(prompt)) return "v4"
  if (/\bv3\b/i.test(prompt)) return "v3"
  return "overview"
}

/**
 * Resolve a routed Aave tool's arguments from the prompt alone, so the turn can
 * prefetch the read and answer in ONE model call — the same single-call shape
 * every other Ask AI data intent uses. Returns undefined when the arguments
 * cannot be resolved confidently, in which case the caller lets the model pick
 * them (and pays for the extra step). `marketName` is never emitted.
 */
export function aaveToolArgsFromPrompt(tool: AaveModelTool, prompt: string): Record<string, unknown> | undefined {
  const chainId = aaveChainId(prompt)
  const version = aaveVersion(prompt)
  switch (tool) {
    case "get_aave_guide":
      return { topic: aaveGuideTopic(prompt) }
    case "search_governance_proposals": {
      const state = AAVE_PROPOSAL_STATES.find((value) => new RegExp(`\\b${value}\\b`, "i").test(prompt))
      return state ? { state } : {}
    }
    case "get_governance_proposal":
    case "get_proposal_votes": {
      const proposalId = prompt.match(/\bproposal\s*#?\s*(\d{1,12})\b/i)?.[1]
      return proposalId ? { proposalId } : undefined
    }
    case "get_hubs":
      return chainId ? { chainId } : {}
    case "get_chains":
      return {}
    case "get_emode_categories": {
      const symbol = aaveSymbol(prompt)
      return { ...(chainId ? { chainId } : {}), ...(symbol ? { symbols: [symbol] } : {}) }
    }
    case "read_aave_positions":
    case "get_user_rewards":
      return { version: version ?? "all", ...(chainId ? { chainId } : {}) }
    case "get_reserve_details": {
      // The token kept on Aave, not the first one named: "my USDC / GHO loop vs holding GHO on Aave" reads GHO.
      const held = HELD_ON_AAVE.exec(prompt)?.[1]
      const symbol = (held ? (AAVE_SYMBOL_WORDS.get(held.toLowerCase()) ?? held.toUpperCase()) : undefined) ?? aaveSymbol(prompt)
      return symbol ? { symbol, ...(version ? { version } : {}), ...(chainId ? { chainId } : {}) } : undefined
    }
    case "get_apy_history": {
      const symbol = aaveSymbol(prompt)
      return symbol
        ? {
            symbol,
            ...(version ? { version } : {}),
            ...(chainId ? { chainId } : {}),
            side: aaveSide(prompt),
            window: aaveWindow(prompt),
          }
        : undefined
    }
    // An action + amount is not safe to infer from free text; let the model bind it.
    case "read_aave_preview":
      return undefined
  }
}
