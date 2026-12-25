/**
 * Server fetchers degrade to the catalog (null / []) when a Convex read fails. Without a log, a deadline, a
 * renamed query or an auth error would look exactly like "no data", so this logs the fetcher name and cause on
 * one line, with no payload.
 */
export type ServerFetchContext = {
  product?: "borrow" | "lend" | "multiply"
  route?: string
  slug?: string
  query?: string
}

function contextLabels(context: ServerFetchContext): string {
  return Object.entries(context)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ")
}

export function reportServerFetchFailure(fetcher: string, error: unknown, context: ServerFetchContext = {}): void {
  const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  const labels = contextLabels(context)
  console.warn(`[server-fetch] ${fetcher}${labels ? ` ${labels}` : ""} fell back: ${reason.slice(0, 300)}`)
}

