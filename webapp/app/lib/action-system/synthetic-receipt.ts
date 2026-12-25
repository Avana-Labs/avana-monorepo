
/** Reference point of the synthetic chain: block 25,000,000 at 1 Jan 2026 00:00 UTC. */
const REFERENCE_BLOCK = 25_000_000
const REFERENCE_TIME_MS = Date.UTC(2026, 0, 1)
/** Mainnet slot time. */
const BLOCK_TIME_MS = 12_000

/** Plausible mainnet-ish block number for a transaction time (epoch ms); never decreases as time moves on. */
export function syntheticBlockFromTime(atMs: number): number {
  return REFERENCE_BLOCK + Math.floor((atMs - REFERENCE_TIME_MS) / BLOCK_TIME_MS)
}
