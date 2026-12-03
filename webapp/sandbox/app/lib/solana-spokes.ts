import type { BorrowSpokeId } from "@sandbox/app/lib/borrow-sim"

/**
 * The Sandbox CDP Spokes whose collateral is a Solana DEX position. Avana's Solana vault program holds
 * the position, its snapshot crosses to the Hub's chain over Chainlink CCIP, and a vault token is the
 * collateral on Aave V4. Every other Spoke is on Ethereum or Base.
 */
export const SOLANA_SPOKE_IDS: ReadonlySet<BorrowSpokeId> = new Set<BorrowSpokeId>([
  "raydium-clmm",
  "meteora-dlmm",
  "meteora-damm-v2",
  "pumpswap",
  "orca-stable",
])

export function isSolanaSpoke(spokeId: string): boolean {
  return SOLANA_SPOKE_IDS.has(spokeId as BorrowSpokeId)
}

/** How each Spoke's DEX holds liquidity, and what the vault takes custody of. */
const SOLANA_LP_PRIMITIVE: Record<string, { sentence: string; holding: string }> = {
  "raydium-clmm": {
    sentence:
      "Liquidity is held as a Raydium CLMM position NFT covering a concentrated price range, priced with tick math like Uniswap v3.",
    holding: "position NFT",
  },
  "meteora-dlmm": {
    sentence:
      "Liquidity is held in a Meteora DLMM position account that spreads it across discrete price bins; Avana's vault opens the position itself.",
    holding: "position account",
  },
  "meteora-damm-v2": {
    sentence: "Liquidity is held as a Meteora DAMM v2 position NFT.",
    holding: "position NFT",
  },
  pumpswap: {
    sentence:
      "Liquidity is held as fungible PumpSwap LP tokens in a full-range x·y=k pool; only listed pools are accepted.",
    holding: "LP tokens",
  },
  "orca-stable": {
    sentence: "Liquidity is held as an Orca Whirlpool position NFT.",
    holding: "position NFT",
  },
}

/** About copy for a Solana DEX pool (the same text the Sandbox snapshot carries). */
export function describeSolanaPool(args: {
  spokeId: string
  spokeLabel: string
  dexLabel: string
  name: string
  stockLeg?: { symbol: string; name: string } | null
}): string {
  const primitive = SOLANA_LP_PRIMITIVE[args.spokeId]
  const text =
    `${args.name} is a ${args.dexLabel} pool on Solana. ${primitive?.sentence ?? ""} ` +
    `Avana's Solana vault program takes custody of the ${primitive?.holding ?? "position"}, and a snapshot of what it holds crosses to the Hub's chain over Chainlink CCIP. ` +
    `A vault token is then minted on Aave V4 as collateral on the ${args.spokeLabel} Spoke, while the position keeps earning swap fees on Solana. ` +
    `Loans are drawn on Aave V4 in GHO, USDC or USDT and arrive on Ethereum or Base, or as USDC on Solana via CCTP. ` +
    `A liquidated position is sold through a Solana Swap Spoke.`
  if (!args.stockLeg) return text
  return `${text} ${args.stockLeg.symbol} is a tokenized ${args.stockLeg.name} share (xStock), so collateral value tracks the ${args.stockLeg.name} share price.`
}

/** Pool FAQs for a Solana DEX pool (the same text the Sandbox snapshot carries). */
export function solanaPoolFaqs(args: {
  spokeId: string
  spokeLabel: string
  dexLabel: string
  name: string
}): Array<{ question: string; answer: string }> {
  const holding = SOLANA_LP_PRIMITIVE[args.spokeId]?.holding ?? "position"
  return [
    {
      question: `What is ${args.name}?`,
      answer: `${args.name} is a ${args.dexLabel} pool on Solana that you can post as collateral on Avana. The position earns swap fees on Solana, and Avana uses its value, after risk parameters, to set borrow power.`,
    },
    {
      question: "How do I use this pool as collateral?",
      answer: `Deposit the ${holding} into Avana's Solana vault program. A snapshot of the position crosses to the Hub's chain over Chainlink CCIP, and a vault token is minted on Aave V4 as collateral on the ${args.spokeLabel} Spoke. You can then borrow GHO, USDC or USDT against it.`,
    },
    {
      question: "Where do loans arrive?",
      answer:
        "Loans are drawn on Aave V4 in GHO, USDC or USDT and arrive on Ethereum or Base. USDC can also be delivered on Solana via CCTP.",
    },
    {
      question: "How do liquidity providers earn?",
      answer:
        "The LP earns a share of swap fees in the pool. More trading usually means more fee flow, but returns still depend on price movement, fee tier, and how much of the time the position stays in range.",
    },
    {
      question: "What happens if the position is liquidated?",
      answer:
        "The vault releases the position to a Solana Swap Spoke, which sells it to repay the debt. Collateral value on Avana follows the latest snapshot sent over CCIP.",
    },
  ]
}

/** Real on-chain pool accounts (live DEX APIs, 2026-12-01). Pools without a verified address are omitted. */
export const SOLANA_POOL_ADDRESSES: Readonly<Record<string, string>> = {
  "raydium-clmm-sol-usdc": "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
  "raydium-clmm-ray-sol": "2AXXcN6oN9bBT5owwmTH53C7QHUXvhLeu718Kqt8rvY2",
  "raydium-clmm-jup-sol": "EZVkeboWeXygtq8LMyENHyXdF5wpYrtExRNH9UwB1qYw",
  "raydium-clmm-sol-usdt": "3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF",
  "meteora-dlmm-sol-usdc": "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6",
  "meteora-dlmm-trump-usdc": "3C5YE97HADPDxZehYq9Cis8AXr9aNyrUsczKzE1nDbW9",
  "meteora-dlmm-jitosol-sol": "BoeMUkCLHchTD31HdXsbDExuZZfcUppSLpYtV3LZTH6U",
  "meteora-dlmm-jupusd-usdc": "DZ2vZJMLKt1cExzyFeyoGV3panTJufRFMiLXJKSa2mPP",
  "meteora-dlmm-mu-usdc": "13MEx6gjRadJNUdmToaGSzgeWHLH7FzScUQS9Mc5nYF5",
  "pumpswap-pump-usdc": "2uF4Xh61rDwxnG9woyxsVQP7zuA6kLFpb3NvnRQeoiSd",
  "pumpswap-pengu-sol": "9qKxzRejsV6Bp2zkefXWCbGvg61c3hHei7ShXJ4FythA",
  "pumpswap-troll-sol": "4w2cysotX6czaUGmmWg13hDpY4QEMG2CzeKYEQyK9Ama",
  "pumpswap-cate-sol": "HMzvsEEmtzHhvZNw9uwbaG85HCTmFnkbhzUx16cy7ca3",
  "orca-stable-pyusd-usdc": "9tXiuRRw7kbejLhZXtxDxYs2REe43uH2e7k1kocgdM9B",
  "orca-stable-usdg-usdc": "9RqDTfwCx2SgxsvKpspQHc38HUo3B6hRd3oR9JR966Ps",
  "orca-stable-usdc-usdt": "4fuUiYxTQ6QCrdSq9ouBYcTM7bqSwYTSyLueGZLTy4T4",
  "orca-stable-pyusd-usde": "FXPopoKVLHeXonysHMEonZZJ4nsUdFqr4RpFuAvLUvFB",
}

export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}`
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

function fnv1a(input: string): number {
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Deterministic base58 string from a seed (Sandbox-only synthetic Solana accounts and signatures). */
export function solanaBase58FromSeed(seed: string, length = 44): string {
  let state = fnv1a(seed) || 1
  let out = ""
  for (let index = 0; index < length; index += 1) {
    // xorshift32
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    out += BASE58[state % 58]
  }
  return out
}

/** "AbCd…WxYz" short form of a Solana account. */
export function shortSolanaAddress(address: string, separator = "…"): string {
  return `${address.slice(0, 4)}${separator}${address.slice(-4)}`
}
