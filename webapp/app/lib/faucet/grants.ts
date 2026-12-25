import "server-only"
import type { Address } from "viem"
import type { ChainKey } from "@/app/lib/chains"

/**
 * What a wallet receives on each chain: every test token of the world, so each Earn, Borrow and Loop market's tokens
 * are in the wallet. Each is worth about $6,250, with more of the ones that are borrowed and paid with (USDC, GHO, USDT,
 * WETH): half of what the reference app starts a wallet with, so the stock serves twice as many people. Tokens are named by symbol; their addresses come from the chain's release manifest
 * (its "token" group) when the grant runs. A USD line is turned into tokens at the token's "<SYMBOL> / USD (primary)"
 * feed when the grant runs. A token the chain does not list fails its line only.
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
 * The ETH a wallet is topped up to with its grant, from the faucet wallet, when it holds less: it pays the wallet's
 * transactions, and it is given once. On Ethereum Sepolia an action costs about 0.001, a pledge or a loop up to 0.005,
 * and a wallet app holds back somewhat more than that before it signs: 0.025 is a visit of about twenty-five actions.
 * FAUCET_GAS_ETH replaces it; "0" gives none.
 */
export const DEFAULT_GAS_ETH: Readonly<Record<ChainKey, string>> = { ethereum: "0.025", base: "0.0005" }

export const GRANT_TOKENS: Readonly<Record<ChainKey, readonly TokenLine[]>> = {
  ethereum: [
    { symbol: "WETH", amount: "2.5" },
    { symbol: "USDC", amount: "12500" },
    { symbol: "USDT", amount: "7500" },
    { symbol: "GHO", amount: "10000" },
    { symbol: "WBTC", amount: "0.09615385" },
    { symbol: "LINK", amount: "347.2222" },
    { symbol: "AAVE", amount: "59.523809" },
    { symbol: "DAI", usd: 6_250 },
    { symbol: "USDe", usd: 6_250 },
    { symbol: "USDS", usd: 6_250 },
    { symbol: "UNI", usd: 6_250 },
    { symbol: "cbETH", usd: 6_250 },
    { symbol: "wstETH", usd: 6_250 },
    { symbol: "rETH", usd: 6_250 },
    { symbol: "cbBTC", usd: 6_250 },
    { symbol: "tBTC", usd: 6_250 },
  ],
  base: [
    { symbol: "WETH", amount: "5" },
    { symbol: "USDC", usd: 25_000 },
    { symbol: "USDT", usd: 15_000 },
    { symbol: "GHO", usd: 20_000 },
    { symbol: "WBTC", usd: 12_500 },
    { symbol: "LINK", usd: 12_500 },
    { symbol: "AAVE", usd: 12_500 },
    { symbol: "DAI", usd: 12_500 },
    { symbol: "USDe", usd: 12_500 },
    { symbol: "USDS", usd: 12_500 },
    { symbol: "UNI", usd: 12_500 },
    { symbol: "cbETH", usd: 12_500 },
    { symbol: "wstETH", usd: 12_500 },
    { symbol: "rETH", usd: 12_500 },
    { symbol: "cbBTC", usd: 12_500 },
    { symbol: "tBTC", usd: 12_500 },
  ],
}
