import "server-only"
import type { Address } from "viem"
import type { ChainKey } from "@/app/lib/chains"

/**
 * What a wallet receives on each chain: the wallet part of the reference app's starting grant, at its amounts (eight
 * tokens worth $12,500 each at the reference prices, after its overwrite of USDC to 25,000, GHO to 20,000, USDT to
 * 15,000 and WETH to 5). Tokens are named by symbol; their addresses come from the chain's release manifest (its
 * "token" group) when the grant runs. On Base the stablecoin and $12,500 lines are USD values, turned into tokens at
 * the token's "<SYMBOL> / USD (primary)" feed when the grant runs.
 */

/** One token line: whole tokens, or a USD value priced at grant time. */
export type TokenLine = { readonly symbol: string; readonly amount: string } | { readonly symbol: string; readonly usd: number }

/** A token line resolved against the chain: its address and whole tokens, as a decimal string. */
export interface TokenGrant {
  readonly symbol: string
  readonly address: Address
  readonly amount: string
}

/**
 * The ETH a wallet is topped up to on its first grant on each chain, from the faucet wallet, when it holds less: it
 * pays the wallet's first transactions. FAUCET_GAS_ETH replaces it on both chains; "0" gives none.
 */
export const DEFAULT_GAS_ETH: Readonly<Record<ChainKey, string>> = { ethereum: "0.005", base: "0.0005" }

export const GRANT_TOKENS: Readonly<Record<ChainKey, readonly TokenLine[]>> = {
  ethereum: [
    { symbol: "WETH", amount: "5" },
    { symbol: "USDC", amount: "25000" },
    { symbol: "USDT", amount: "15000" },
    { symbol: "GHO", amount: "20000" },
    { symbol: "WBTC", amount: "0.19230769" },
    { symbol: "LINK", amount: "694.4444" },
    { symbol: "AAVE", amount: "119.047619" },
  ],
  base: [
    { symbol: "WETH", amount: "5" },
    { symbol: "USDC", usd: 25_000 },
    { symbol: "USDT", usd: 15_000 },
    { symbol: "GHO", usd: 20_000 },
    { symbol: "WBTC", usd: 12_500 },
    { symbol: "LINK", usd: 12_500 },
    { symbol: "AAVE", usd: 12_500 },
  ],
}
