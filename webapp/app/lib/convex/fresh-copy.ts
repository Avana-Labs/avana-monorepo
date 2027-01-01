import "server-only"
import { unstable_cache } from "next/cache"

/**
 * The oldest shared copy a render may show. Next's data cache hands out a stale copy while it refreshes in the
 * background, however old it is: after a quiet half hour the next visitor got the half-hour-old rates while a market's
 * own page, read later, showed the new ones. Past this age the render reads Convex itself.
 */
export const SHARED_COPY_MAX_AGE_MS = 60_000

export const isFreshCopy = (readAt: unknown, now = Date.now()) =>
  typeof readAt === "number" && now - readAt <= SHARED_COPY_MAX_AGE_MS

/** `unstable_cache` of a read, never older than {@link SHARED_COPY_MAX_AGE_MS}. A failed read is never kept: it throws. */
export async function freshSharedCopy<T>(keyParts: string[], revalidate: number, read: () => Promise<T>): Promise<T> {
  const copy = await unstable_cache(async () => ({ value: await read(), readAt: Date.now() }), keyParts, { revalidate })()
  return isFreshCopy(copy.readAt) ? copy.value : read()
}
