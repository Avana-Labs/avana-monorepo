const kindOf = (value: object) => Object.prototype.toString.call(value).slice(8, -1)

/** Whether two answers (plain data, as `structuredClone` returns it) say the same. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  const kind = kindOf(a)
  if (kind !== kindOf(b)) return false
  if (kind === "Date") return (a as Date).getTime() === (b as Date).getTime()
  // Maps, sets and buffers are not compared field by field: another copy counts as another value.
  if (kind !== "Object") return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>]
  return keys.every((key) => Object.hasOwn(b, key) && sameValue(left[key], right[key]))
}
