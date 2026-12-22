import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"

/**
 * What the chain last answered about a wallet, kept on this device (S7-07, S7-96): a return visit paints it at once and
 * the chain's own answer replaces it. Only the reading wallet's figures, on its own device; nothing is sent anywhere.
 */

const PREFIX = "avana:chain:v1:"
/** A copy older than this is not painted. */
const MAX_AGE_MS = 24 * 60 * 60_000

/** JSON has no bigint and no infinity (a loop's leverage can be one): both are kept as tagged text. */
const encode = (_: string, value: unknown) =>
  typeof value === "bigint" ? { $int: `${value}` } : value === Infinity ? { $inf: true } : value
const decode = (_: string, value: unknown) => {
  if (typeof value !== "object" || value === null) return value
  if ("$int" in value) return BigInt((value as { $int: string }).$int)
  return "$inf" in value ? Infinity : value
}

const keyOf = (kind: string, wallet: string) => `${PREFIX}${kind}:${wallet.toLowerCase()}`

export function readDeviceCopy<T>(kind: string, wallet: string): T | null {
  return safeReadParsed<T | null>(
    keyOf(kind, wallet),
    (raw) => {
      const { at, value } = JSON.parse(raw, decode) as { at: number; value: T }
      return Date.now() - at > MAX_AGE_MS ? null : value
    },
    () => null,
  )
}

export function saveDeviceCopy(kind: string, wallet: string, value: unknown): void {
  safeSetItem(keyOf(kind, wallet), JSON.stringify({ at: Date.now(), value }, encode))
}
