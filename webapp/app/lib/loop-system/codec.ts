/**
 * JSON codec for values that carry bigints (a reviewed quote's Step[] and Limits, a receipt's totals). Bigints are
 * written as `{"$bigint":"<decimal>"}` so a round trip returns the exact same arguments the LP reviewed.
 */

const TAG = "$bigint"

export function serializeLoopValue(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === "bigint" ? { [TAG]: entry.toString() } : entry,
  )
}

export function deserializeLoopValue<T>(serialized: string): T {
  return JSON.parse(serialized, (_key, entry: unknown) => {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const record = entry as Record<string, unknown>
      const keys = Object.keys(record)
      if (keys.length === 1 && keys[0] === TAG && typeof record[TAG] === "string" && /^-?\d+$/.test(record[TAG])) {
        return BigInt(record[TAG])
      }
    }
    return entry
  }) as T
}
