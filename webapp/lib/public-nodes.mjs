/** A visitor's reads go straight to them from the visitor's own address, so they cost the app's paid node and its relay (`/api/rpc/<chain>`) nothing, with ten visitors or ten thousand; the relay answers what they refuse or fail. */
export const PUBLIC_NODES = /** @type {Readonly<Record<number, readonly string[]>>} */ ({
  1: ["https://ethereum-rpc.publicnode.com", "https://rpc.mevblocker.io"],
  8453: ["https://base-rpc.publicnode.com"],
  11155111: ["https://ethereum-sepolia-rpc.publicnode.com"],
  84532: ["https://base-sepolia-rpc.publicnode.com"],
})
