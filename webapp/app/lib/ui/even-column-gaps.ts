/**
 * Even gaps between a desktop table's columns (F17), worked out before anything paints. Equal column widths still leave
 * uneven gaps, as one column's figures ("25.00K USDC") fill it while the next ("4.80%") leaves a hole. So each table
 * states how wide each column's widest content is, and the room left in the row is shared out equally.
 *
 * Nothing here measures the page: a table sized from its rendered text moved its columns each time a number, a font or
 * a row arrived (24 Dec). The same widths hold for the neutral version and the filled one.
 */
export type EvenGapRole = "fixed" | "identity" | "figure"

export interface EvenGapColumn {
  role: EvenGapRole
  /** A fixed column's width; any other column's widest content, its cell padding included. */
  width: number
}

/** The pair column's narrowest width: below it the row is too narrow to share out. */
export const IDENTITY_FLOOR_PX = 180

/** The widths that give every gap the same size, or null when the row is too narrow for the pair column's floor. */
export function evenGapWidths(columns: readonly EvenGapColumn[], total: number, identityFloor: number): number[] | null {
  const shares = columns.filter((column) => column.role !== "fixed").length
  if (shares === 0) return null
  const used = columns.reduce((sum, column) => sum + column.width, 0)
  const spare = total - used
  if (spare >= 0) {
    const gap = spare / shares
    return columns.map((column) => (column.role === "fixed" ? column.width : column.width + gap))
  }
  // Too narrow for every figure whole and the pair name whole: the figures stay whole, the pair name truncates.
  const identityWidth = columns.reduce(
    (rest, column) => (column.role === "identity" ? rest : rest - column.width),
    total,
  )
  const identities = columns.filter((column) => column.role === "identity").length
  if (identities !== 1 || identityWidth < identityFloor) return null
  return columns.map((column) => (column.role === "identity" ? identityWidth : column.width))
}

/**
 * The `<col>` widths of an evenly spaced row: the # and buttons in px, the pair column the rest ("auto"), and each
 * figure its content plus its share of the gap, as a percentage of `rowPx`, so a wider row grows every gap alike.
 */
export function evenGapColWidths(columns: readonly EvenGapColumn[], rowPx: number): string[] {
  const widths = evenGapWidths(columns, rowPx, IDENTITY_FLOOR_PX) ?? columns.map((column) => column.width)
  return columns.map((column, index) => {
    if (column.role === "identity") return "auto"
    if (column.role === "fixed") return `${column.width}px`
    return `${((widths[index] / rowPx) * 100).toFixed(3)}%`
  })
}
