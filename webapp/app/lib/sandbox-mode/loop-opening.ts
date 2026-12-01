/**
 * A Sandbox loop the wallet is about to open (no position yet) travels through the Loop session as a
 * position id `sandbox-open:<multiply market id>:<collateral amount>`.
 */
export const SANDBOX_OPENING_PREFIX = "sandbox-open:"

export function parseSandboxOpening(positionId: string): { marketId: string; amount: number } | null {
  if (!positionId.startsWith(SANDBOX_OPENING_PREFIX)) return null
  const rest = positionId.slice(SANDBOX_OPENING_PREFIX.length)
  const at = rest.lastIndexOf(":")
  if (at <= 0) return null
  const amount = Number(rest.slice(at + 1))
  return Number.isFinite(amount) && amount > 0 ? { marketId: rest.slice(0, at), amount } : null
}
