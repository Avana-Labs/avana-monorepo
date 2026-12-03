import "server-only"

const pending = new Map<string, Promise<unknown>>()

/** Share overlapping public reads without retaining their result after settlement. */
export function shareMarketRead<T>(keyParts: readonly string[], read: () => Promise<T>): Promise<T> {
  const key = JSON.stringify(keyParts)
  const current = pending.get(key)
  if (current) return current as Promise<T>
  if (pending.size >= 256) return read()

  const promise = Promise.resolve().then(read).finally(() => pending.delete(key))
  pending.set(key, promise)
  return promise
}
