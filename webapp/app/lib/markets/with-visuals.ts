/** One row of `markets.listMarketVisuals`: a list row's icons, apart from the list rows so they are not re-sent each sample. */
export type MarketVisualsRow = { readonly slug: string; readonly scope: string; readonly visuals: readonly unknown[] }

/**
 * The list rows with their icons from `markets.listMarketVisuals`. A row that already carries icons (an older
 * deployment, a sandbox snapshot) keeps them; with no icons read yet the rows pass through unchanged.
 */
export function withMarketVisuals<T extends { slug: string; scope?: string; visuals?: unknown }>(
  rows: readonly T[],
  visuals: readonly MarketVisualsRow[] | null | undefined,
): T[] {
  if (!visuals || visuals.length === 0) return rows as T[]
  const byKey = new Map(visuals.map((v) => [`${v.scope}:${v.slug}`, v.visuals]))
  return rows.map((row) => {
    if (row.visuals) return row
    const v = byKey.get(`${row.scope}:${row.slug}`)
    return v ? { ...row, visuals: v } : row
  })
}
