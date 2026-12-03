/**
 * Deterministic receipt trimmings for simulated (Sandbox) transactions.
 *
 * The synthetic ledger doesn't record a block number or gas fee, but a receipt looks
 * bare without them. The block comes from the transaction time, so later transactions
 * always sit in later blocks; the fee comes from the hash. Both are pure (no
 * Date.now()/Math.random()), so the inline success stage and the transaction permalink
 * show the same values for the same transaction.
 */
function hashSeed(hash: string, salt: number): number {
  let value = salt
  for (let i = 0; i < hash.length; i += 1) {
    value = (value * 31 + hash.charCodeAt(i)) >>> 0
  }
  return value
}

/** Reference point of the synthetic chain: block 25,000,000 at 1 Jan 2026 00:00 UTC. */
const REFERENCE_BLOCK = 25_000_000
const REFERENCE_TIME_MS = Date.UTC(2026, 0, 1)
/** Mainnet slot time. */
const BLOCK_TIME_MS = 12_000

/** Plausible mainnet-ish block number for a transaction time (epoch ms); never decreases as time moves on. */
export function syntheticBlockFromTime(atMs: number): number {
  return REFERENCE_BLOCK + Math.floor((atMs - REFERENCE_TIME_MS) / BLOCK_TIME_MS)
}

/** Plausible network fee in USD (~$0.20–$1.14), stable per hash. */
export function syntheticNetworkFeeUsdFromHash(hash: string): number {
  return Math.round((0.2 + (hashSeed(hash, 17) % 95) / 100) * 100) / 100
}
