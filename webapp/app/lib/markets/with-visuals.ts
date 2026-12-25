export type MarketVisualsRow = { readonly slug: string; readonly scope: string; readonly visuals: readonly unknown[] }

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
