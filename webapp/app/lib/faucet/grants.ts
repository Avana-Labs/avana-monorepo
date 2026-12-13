import "server-only"
import type { Address } from "viem"
import type { ChainKey } from "@/app/lib/chains"

/**
 * What a wallet receives on each chain: every test token of the world, so each Earn, Borrow and Loop market's tokens
 * are in the wallet. The first seven are the reference app's starting grant at its amounts (eight tokens worth $12,500
 * each at the reference prices, after its overwrite of USDC to 25,000, GHO to 20,000, USDT to 15,000 and WETH to 5);
 * the other nine are $12,500 each. Tokens are named by symbol; their addresses come from the chain's release manifest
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
 * The ETH a wallet is topped up to on its first grant on each chain, from the faucet wallet, when it holds less: it
 * pays the wallet's transactions. A full testnet tour measured about 22M gas, about 0.034 ETH at the 1.5 gwei MetaMask
 * reserves, and MetaMask holds back the biggest transaction's fee on top (8 Dec 2026), so Ethereum Sepolia grants 0.05.
 * FAUCET_GAS_ETH replaces it; "0" gives none.
 */
export const DEFAULT_GAS_ETH: Readonly<Record<ChainKey, string>> = { ethereum: "0.05", base: "0.0005" }

/** "Get gas": a granted wallet holding less than this much ETH may be topped back up to its chain's gas amount. */
export const GAS_REFILL_BELOW_ETH = "0.01"

/** One "Get gas" refill per wallet and chain in this long. */
export const GAS_REFILL_EVERY_MS = 24 * 60 * 60 * 1000

export const GRANT_TOKENS: Readonly<Record<ChainKey, readonly TokenLine[]>> = {
  ethereum: [
    { symbol: "WETH", amount: "5" },
    { symbol: "USDC", amount: "25000" },
    { symbol: "USDT", amount: "15000" },
    { symbol: "GHO", amount: "20000" },
    { symbol: "WBTC", amount: "0.19230769" },
    { symbol: "LINK", amount: "694.4444" },
    { symbol: "AAVE", amount: "119.047619" },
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
