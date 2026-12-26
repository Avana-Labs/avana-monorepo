/**
 * The LP-NFT contracts whose whole transfer history the app reads for a wallet (`transferredTokenIds` in
 * swap-system/chain-wallet-balances.ts), by chain id, lower-case: the Uniswap v4 PositionManager and Avana's
 * UniswapV2Positions of the chain's verified release manifest (contracts/deployments/verified). Only these may send
 * a history read to the paid node.
 */
export const HISTORY_LOG_CONTRACTS: Readonly<Record<number, ReadonlySet<string>>> = {
  11155111: new Set([
    // uniswap-v4 PositionManager
    "0x429ba70129df741b2ca2a85bc3a2a3328e5c09b4",
    // uniswap-v2 UniswapV2Positions
    "0x77f88c6889b8dd038997a9a2d39099c2725dd5f0",
  ]),
}

/** keccak256("Transfer(address,address,uint256)"): the ERC-721 transfer the history read filters on. */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
