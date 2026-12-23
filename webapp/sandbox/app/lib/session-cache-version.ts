/**
 * Single source of truth for the sandbox session localStorage cache version.
 *
 * Every per-product session storage prefix (borrow / lend / multiply / swap /
 * rewards) embeds this segment. Bump it whenever a price baseline or an engine
 * formula changes in a way that makes previously persisted session state stale —
 * old keys are simply no longer read, so the next load rebuilds from the current
 * baseline instead of silently surfacing yesterday's numbers.
 *
 * History:
 *  - v1: first session format.
 *  - v2: single sandbox price baseline (ETH $1934, not $3500) + downstream
 *        engine/read-model corrections. v1 sessions cached the old prices.
 *  - v3: concise pool venue label ("Uniswap v2 LPs", not "Uniswap ·
 *        Constant-product LP tokens"). v2 sessions persisted the old venue string.
 *  - v4: the app's token names (GHO, Ether, Aave Token) and the Umbrella's three listed reserves. v3 sessions
 *        persisted the old names and the WETH reserve.
 *  - v5: the Aerodrome markets on Base (chain id 8453) and the liquidation bonus range with the Governance value as
 *        its max. v4 sessions persisted the markets on Ethereum.
 *  - v6: the token names Chainlink and Aave. v5 sessions persisted "ChainLink Token" and "Aave Token".
 *  - v7: Aave's token names again (ChainLink Token, Aave Token, Coinbase BTC, Wrapped BTC, ...; cbETH "Coinbase ETH")
 *        and the Hub rates on Aave's curve (22 Dec 2026). v6 sessions persisted the older names and rates.
 */
export const SESSION_CACHE_VERSION = "v7"
