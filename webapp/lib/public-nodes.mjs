/**
 * Keyless public nodes the browser reads a chain from, by chain id, in the order it tries them. A visitor's reads go
 * straight to them from the visitor's own address, so they cost the app's paid node and its relay (`/api/rpc/<chain>`)
 * nothing, with ten visitors or ten thousand; the relay answers what they refuse or fail.
 *
 * Tested on 21 Dec 2026 with the app's kinds of request (a 40-call batch, a call 100 blocks back, `eth_simulateV1`, 30
 * calls at once, logs of 10 addresses over 1,800 blocks, all with the app's origin): PublicNode took them all on the
 * four chains, MEV Blocker on Ethereum (27 of the 30 at once). dRPC refused the batch and the logs, Base's own node the
 * batch and the 30 at once, Cloudflare the batch and the simulation; Tenderly, thirdweb and 1RPC each refused at least
 * one without a key. None of them serves logs from block 0 (archive data).
 * A chain not listed here (the local forks) reads through the relay alone.
 */
export const PUBLIC_NODES = /** @type {Readonly<Record<number, readonly string[]>>} */ ({
  1: ["https://ethereum-rpc.publicnode.com", "https://rpc.mevblocker.io"],
  8453: ["https://base-rpc.publicnode.com"],
  11155111: ["https://ethereum-sepolia-rpc.publicnode.com"],
  84532: ["https://base-sepolia-rpc.publicnode.com"],
})
