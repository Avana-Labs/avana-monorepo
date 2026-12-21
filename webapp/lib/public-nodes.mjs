/**
 * Keyless public nodes the browser reads a chain from, by chain id. A visitor's reads go straight to them, so they cost
 * the app's paid node and its relay (`/api/rpc/<chain>`) nothing; the relay answers what they refuse or fail.
 *
 * Tested on 21 Dec 2026 with the app's own calls (a 40-call batch, a call at a block 120 back, `eth_simulateV1`, 30 calls
 * at once): PublicNode took them all. dRPC, Tenderly, thirdweb and 1RPC each refused at least one without a key.
 * A chain not listed here (mainnet, the local forks) reads through the relay alone.
 */
export const PUBLIC_NODES = /** @type {Readonly<Record<number, string>>} */ ({
  11155111: "https://ethereum-sepolia-rpc.publicnode.com",
})
