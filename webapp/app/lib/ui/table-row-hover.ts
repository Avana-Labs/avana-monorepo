import { evenGapColWidths, IDENTITY_FLOOR_PX, type EvenGapColumn, type EvenGapRole } from "@/app/lib/ui/even-column-gaps"

export const TABLE_BASE = "text-[12px]"

export const TABLE_HEADER_CELL =
  "bg-table-header text-[13px] font-normal normal-case tracking-normal text-muted-foreground"

/** The one header strip every data table uses: a 34px band, 6px over and under its label, with rounded ends and 13px regular sentence-case muted labels that never wrap. */
export const TABLE_HEADER_ROW =
  "h-[34px] text-left text-[13px] text-muted-foreground [&>th]:h-[34px] [&>th]:py-1.5 [&>th]:whitespace-nowrap [&>th]:bg-table-header [&>th]:align-middle [&>th]:text-[13px] [&>th]:font-normal [&>th]:!normal-case [&>th]:tracking-normal [&>th]:text-muted-foreground [&>th:first-child]:rounded-s-lg [&>th:last-child]:rounded-e-lg"

export type TableSortDirection = "asc" | "desc"

export function tableAriaSort(active: boolean, direction: TableSortDirection): "ascending" | "descending" | "none" {
  if (!active) return "none"
  return direction === "asc" ? "ascending" : "descending"
}

export function formatTableHeaderLabel(label: string): string {
  return label
}

export const TABLE_BODY_ROW = "h-[66px]"

/** Primary body text: 15px regular, in the foreground colour (the Loop table's). */
export const TABLE_CELL_PRIMARY =
  "text-[15px] font-normal tracking-normal text-foreground dark:text-white md:text-[15px]"

/**
 * Geometry only, for sub-lines carrying a semantic tone. Use these plus the tone class: the
 * color-bearing variants below bake in a `dark:text-white/XX` two-class selector that outranks
 * a single-class tone and would grey it out in dark mode.
 */
export const TABLE_CELL_SECONDARY_UNCOLORED = "mt-0.5 text-[13px] font-normal tracking-normal md:text-[13px]"
export const TABLE_CELL_CAPTION_UNCOLORED = "mt-0.5 text-[13px] tracking-normal"

export const TABLE_CELL_SECONDARY = `${TABLE_CELL_SECONDARY_UNCOLORED} text-muted-foreground dark:text-white/38`

/** Caption under a stacked metric (per day, liquidation value). */
export const TABLE_CELL_CAPTION = `${TABLE_CELL_CAPTION_UNCOLORED} text-muted-foreground dark:text-white/40`

export const TABLE_CELL_NUMERIC = `${TABLE_CELL_PRIMARY} tabular-nums whitespace-nowrap`

export const TABLE_CELL_INDEX = "align-middle text-[15px] font-normal tabular-nums text-muted-foreground"

export const TABLE_INDEX_COL = "hidden w-12 sm:table-column"
export const TABLE_INDEX_HEADER = "hidden pl-4 pr-2 sm:table-cell"
export const TABLE_INDEX_BODY = `hidden pl-4 pr-2 sm:table-cell ${TABLE_CELL_INDEX}`

export const PHONE_INDEX_COL = "w-7 sm:w-12"
export const PHONE_INDEX_HEADER = "pl-1 pr-0 sm:pl-4 sm:pr-2"
export const PHONE_INDEX_BODY = `pl-1 pr-0 sm:pl-4 sm:pr-2 ${TABLE_CELL_INDEX}`

export const PHONE_FIGURE_HEADER = "pl-2 pr-4 text-right max-sm:rounded-e-lg sm:hidden"
export const PHONE_FIGURE_BODY =
  "overflow-hidden pl-2 pr-4 text-right align-middle bg-center bg-no-repeat bg-[length:100%_calc(100%-14px)] group-hover:[background-image:linear-gradient(hsl(var(--hover-overlay)),hsl(var(--hover-overlay)))] group-hover:rounded-e-radius-lg sm:hidden"

export const TABLE_CELL_PADDING = "py-2 px-4"

export const TABLE_CELL_PADDING_LEADING = "py-2 pl-6 pr-3"

export const TABLE_PHONE_INDEX_CELL = "max-sm:pl-1 max-sm:pr-0"

export const TABLE_CELL_PADDING_TRAILING = "py-2 px-4 pr-5"

/** Painted as a background image so an opaque cell (the pinned column) keeps its own fill under it. */
export const TABLE_ROW_HOVER_BAND =
  "bg-center bg-no-repeat bg-[length:100%_calc(100%-14px)] group-hover:[background-image:linear-gradient(hsl(var(--hover-overlay)),hsl(var(--hover-overlay)))]"
export const TABLE_ROW_HOVER_BG = TABLE_ROW_HOVER_BAND
export const TABLE_ROW_HOVER_LEFT = TABLE_ROW_HOVER_BG
export const TABLE_ROW_HOVER_RIGHT = TABLE_ROW_HOVER_BG

/** Column kinds shared by every desktop table, with the width (px, padding included) each one needs to show its content without truncating. */
export const TABLE_COLUMN_MIN_PX = {
  /** `#` row index (one or two digits): narrow, so a market list's asset name fits whole on its one line. */
  index: 44,
  /** `#` row index in the narrower dashboard column (pairs with `identityCompactIndexed`). */
  indexCompact: 48,
  /** Asset / pool / loop identity (icon + two text lines). Pinned while the rest scrolls. */
  identity: 264,
  /** Identity in the narrower dashboard column. Pinned like `identity`. */
  identityCompact: 248,
  /** `identityCompact` after a leading `indexCompact` column: the index takes the identity's old 24px leading inset, so the pair adds only 4px and every dashboard table still fits its column. */
  identityCompactIndexed: 204,
  /** Market list identity (Earn, Borrow, Loop): the widest name on its one line ("Coinbase Wrapped ETH", never wrapped to a third line) plus one even gap, so Asset isn't a wide void. */
  identityMarket: 222,
  /** Short single value: APY, fees, LTV, leverage, premium. */
  compact: 104,
  /** Token amount over a USD sub-line. */
  metric: 136,
  /** A market list's figure column when every figure column shares one width (Earn and Borrow: Wallet balance, APY, totals, Utilization, Available), so the gaps between them are even, as in Aave's tables, and five fit at 1280. */
  even: 124,
  /** Market lists (Earn, Borrow, Loop) size each figure column to its widest content plus one even gap, measured at 1440: a token amount over USD ("52.49K EURC"), a short rate ("4.99%"), a utilization ring ("67%"). */
  amount: 156,
  rate: 100,
  /** Borrow's "Fee APY", once "Fee APY (24h)" ("Gebühren-APY (24 Std.)", 169px at 13px with its padding, wrapped to two lines in 11 languages). */
  feeRate: 146,
  ring: 120,
  /** Value over a long sub-line (e.g. wallet value over its P/L). */
  metricWide: 176,
  /** Capacity-filled ring + percentage (header label is the long one). */
  gauge: 164,
  /** One action button. */
  action: 160,
  /** Row button plus its ⋯ menu, with a clear gap before the last figure. */
  actionMore: 176,
  /** One action button in the narrower dashboard column (no "Review risk"-length labels). */
  actionCompact: 144,
  /** One button on desktop, two on phones (e.g. My Deposits: Withdraw, plus Add on phones). */
  actionPhone2: 144,
  /** Two action buttons side by side. */
  actions2: 212,
  /** Bare row-open arrow. */
  arrow: 72,
} as const

export type TableColumnKind = keyof typeof TABLE_COLUMN_MIN_PX

const ANCHOR_KINDS: ReadonlySet<TableColumnKind> = new Set([
  "index",
  "indexCompact",
  "identity",
  "identityCompact",
  "identityCompactIndexed",
  "identityMarket",
  "action",
  "actionMore",
  "actionCompact",
  "actionPhone2",
  "actions2",
  "arrow",
])

const ANCHOR_FLOOR_PX: Partial<Record<TableColumnKind, number>> = {
  index: 44,
  indexCompact: 44,
  identity: 232,
  identityCompact: 228,
  identityCompactIndexed: 196,
  identityMarket: 196,
  action: 144,
  actionMore: 168,
  actionCompact: 140,
  actionPhone2: 140,
  actions2: 204,
  arrow: 56,
}

/** Market pages' content column (`max-w-[1120px]`). */
export const MARKET_TABLE_REFERENCE_PX = 1120

/** Dashboard main column beside the activity rail at the 1120px page width: 1120 - 360 (rail) - 48 (gap). */
export const DASHBOARD_TABLE_REFERENCE_PX = 712

export type TableColumnLayout = {
  kinds: readonly TableColumnKind[]
  minWidth: number
  /** Per-column `<col>` widths as percentages. */
  widths: string[]
  fit?: TableFit
}

/** Turns an ordered list of column kinds into a `table-fixed` layout (percentages only — browsers ignore `calc()` in column widths). */
export function tableColumnLayout(
  kinds: readonly TableColumnKind[],
  {
    referenceWidth = MARKET_TABLE_REFERENCE_PX,
    upperWidth,
  }: {
    referenceWidth?: number
    /** Given, each anchor takes no more than its own width there, but never less than its floor at `referenceWidth`, so at the wide end of a tier the freed room goes to the data columns instead of widening the action column into an empty gap before its button. */
    upperWidth?: number
  } = {},
): TableColumnLayout {
  const anchorShare = (kind: TableColumnKind) =>
    upperWidth && upperWidth > referenceWidth
      ? Math.max(
          (ANCHOR_FLOOR_PX[kind] ?? TABLE_COLUMN_MIN_PX[kind]) / referenceWidth,
          TABLE_COLUMN_MIN_PX[kind] / upperWidth,
        )
      : TABLE_COLUMN_MIN_PX[kind] / referenceWidth
  const anchorTotal = kinds.reduce((sum, kind) => (ANCHOR_KINDS.has(kind) ? sum + anchorShare(kind) : sum), 0)
  const flexPx = kinds.reduce((sum, kind) => (ANCHOR_KINDS.has(kind) ? sum : sum + TABLE_COLUMN_MIN_PX[kind]), 0)
  const flexTotal = Math.max(0, 1 - anchorTotal)
  const shares = kinds.map((kind) =>
    ANCHOR_KINDS.has(kind) || flexPx === 0
      ? anchorShare(kind) / (flexPx === 0 ? anchorTotal : 1)
      : (flexTotal * TABLE_COLUMN_MIN_PX[kind]) / flexPx,
  )
  const minWidth = Math.ceil(
    Math.max(
      ...kinds.map((kind, index) => {
        const floor = ANCHOR_KINDS.has(kind)
          ? (ANCHOR_FLOOR_PX[kind] ?? TABLE_COLUMN_MIN_PX[kind])
          : TABLE_COLUMN_MIN_PX[kind]
        return shares[index] > 0 ? floor / shares[index] : 0
      }),
    ) - 1e-6, // float dust (727.0000001) must not round a column at its floor up a pixel past its row
  )
  return { kinds, minWidth, widths: shares.map((share) => `${(share * 100).toFixed(3)}%`) }
}

/** Wide enough for a token amount over its USD line ("52.49K EURC") and an English heading on one line with its sort arrow; the market lists' longest row (Borrow's collateral pools, five figures beside the pair at its floor) still fits whole in the 1120px column at xl and the 983px row at lg. */
export const TABLE_FIGURE_PX = 132

/** One even column system: the # and the row's action columns keep their fixed widths, every figure column takes the same `figurePx`, and the identity (Asset) column takes what is left, never less than its floor (its name truncates on one line). */
export function evenTableColumnLayout(
  kinds: readonly TableColumnKind[],
  { figurePx = TABLE_FIGURE_PX }: { figurePx?: number } = {},
): TableColumnLayout {
  const isIdentity = (kind: TableColumnKind) => IDENTITY_KINDS.has(kind)
  const widthOf = (kind: TableColumnKind) => (ANCHOR_KINDS.has(kind) ? TABLE_COLUMN_MIN_PX[kind] : figurePx)
  const minWidth = kinds.reduce(
    (sum, kind) => sum + (isIdentity(kind) ? (ANCHOR_FLOOR_PX[kind] ?? TABLE_COLUMN_MIN_PX[kind]) : widthOf(kind)),
    0,
  )
  return {
    kinds,
    minWidth,
    widths: kinds.map((kind) => (isIdentity(kind) ? "auto" : `${widthOf(kind)}px`)),
  }
}

export function evenGapRole(kind: TableColumnKind | undefined): EvenGapRole {
  if (!kind) return "figure"
  if (kind.startsWith("index") || kind.startsWith("action") || kind === "arrow") return "fixed"
  if (kind.startsWith("identity")) return "identity"
  return "figure"
}

function evenGapLayout(columns: readonly TableColumnSpec[], rowPx: number): { widths: string[]; minWidth: number } | null {
  const sized: EvenGapColumn[] = []
  for (const { kind, contentPx } of columns) {
    const role = evenGapRole(kind)
    if (role !== "fixed" && contentPx === undefined) return null
    sized.push({ role, width: role === "fixed" ? TABLE_COLUMN_MIN_PX[kind] : (contentPx ?? 0) })
  }
  const minWidth = sized.reduce((sum, { role, width }) => sum + (role === "identity" ? IDENTITY_FLOOR_PX : width), 0)
  return { widths: evenGapColWidths(sized, rowPx), minWidth }
}

export type TableBreakpoint = "sm" | "md" | "lg" | "xl"

export type TableFitTier = "phone" | "sm" | "md" | "lg"

const FIT_TIERS: readonly TableFitTier[] = ["phone", "sm", "md", "lg"]
const TIER_RANK: Record<TableFitTier, number> = { phone: 0, sm: 1, md: 2, lg: 3 }
const BREAKPOINT_RANK: Record<TableBreakpoint, number> = { sm: 1, md: 2, lg: 3, xl: 4 }
const IDENTITY_KINDS: ReadonlySet<TableColumnKind> = new Set(["identity", "identityCompact", "identityCompactIndexed", "identityMarket"])

export const TABLE_HIDDEN_BELOW: Record<TableBreakpoint, string> = {
  sm: "max-sm:hidden",
  md: "max-md:hidden",
  lg: "max-lg:hidden",
  xl: "max-xl:hidden",
}

/** The header strip's rounded ends on the header cell that starts or ends a tier's visible row. */
const TIER_ROUNDED_START: Record<TableFitTier, string> = {
  phone: "max-sm:rounded-s-lg",
  sm: "sm:max-md:rounded-s-lg",
  md: "md:max-lg:rounded-s-lg",
  lg: "lg:max-xl:rounded-s-lg",
}
const TIER_ROUNDED_END: Record<TableFitTier, string> = {
  phone: "max-sm:rounded-e-lg",
  sm: "sm:max-md:rounded-e-lg",
  md: "md:max-lg:rounded-e-lg",
  lg: "lg:max-xl:rounded-e-lg",
}

export const MARKET_TABLE_TIER_PX: Readonly<Record<TableBreakpoint, number>> = {
  sm: 599,
  md: 727,
  lg: 983,
  xl: MARKET_TABLE_REFERENCE_PX,
}

/** A market page's table row on a 390px phone (between its 12px gutters). Phone widths are shares of it. */
export const PHONE_TABLE_ROW_PX = 366

/** Leave it unset only on the identity column and the one figure phones keep beside it: phones show those two, the second figure as the first one's sub-line (`PhoneSubline`, under a `PhoneFigureHeader`). - `phonePx`: that figure column's width on a 390px phone (a share of the row, so it scales with the phone). */
export type TableColumnSpec = { kind: TableColumnKind; from?: TableBreakpoint; phonePx?: number; contentPx?: number }

type CssVars = Record<`--${string}`, string>

export type TableFit = {
  columnVars: ReadonlyArray<Readonly<CssVars>>
  columnClasses: readonly string[]
  /** The table's min width at sm, md and lg (`--table-min-<tier>`). Phones have none: their row always fits. */
  tableVars: Readonly<CssVars>
  /** The same min widths in px. */
  minWidths: Readonly<Record<Exclude<TableFitTier, "phone">, number>>
}

export type FittedTableLayout<K extends string> = TableColumnLayout & {
  fit: TableFit
  cell: Readonly<Record<K, string>>
  /** Per column: the classes for its `<th>`: the cell's, plus the strip's rounded end where it starts or ends the row. */
  header: Readonly<Record<K, string>>
}

export const TABLE_FIT_COL_CLASS =
  "max-sm:!w-[var(--table-col-phone)] sm:max-md:!w-[var(--table-col-sm)] md:max-lg:!w-[var(--table-col-md)] lg:max-xl:!w-[var(--table-col-lg)]"

/** A fitted table's min width below xl (its inline min width is the xl one). Literal for Tailwind. */
export const TABLE_FIT_MIN_WIDTH_CLASS =
  "max-sm:!min-w-0 sm:max-md:!min-w-[var(--table-min-sm)] md:max-lg:!min-w-[var(--table-min-md)] lg:max-xl:!min-w-[var(--table-min-lg)]"

function phoneWidths(specs: readonly TableColumnSpec[], rowPx: number): string[] {
  const figurePx = (spec: TableColumnSpec) => spec.phonePx ?? TABLE_COLUMN_MIN_PX[spec.kind]
  const figures = specs.filter((spec) => !IDENTITY_KINDS.has(spec.kind))
  const identities = specs.length - figures.length
  const figuresPx = figures.reduce((sum, spec) => sum + figurePx(spec), 0)
  const identityPx = identities > 0 ? Math.max(0, rowPx - figuresPx) / identities : 0
  const totalPx = identities > 0 ? Math.max(rowPx, figuresPx) : figuresPx
  return specs.map((spec) => {
    const px = IDENTITY_KINDS.has(spec.kind) ? identityPx : figurePx(spec)
    return `${((px / Math.max(1, totalPx)) * 100).toFixed(3)}%`
  })
}

/** A table that drops columns instead of scrolling: the full `evenTableColumnLayout` table from xl, and below it only the columns whose `from` breakpoint has been reached, laid out the same way (equal figure columns, the identity column the rest); each tier's min width fits its narrowest row (`MARKET_TABLE_TIER_PX`) so no column is cut. */
export function fittedTableLayout<K extends string>(
  columns: Readonly<Record<K, TableColumnSpec>>,
  { phoneRowPx = PHONE_TABLE_ROW_PX }: { phoneRowPx?: number } = {},
): FittedTableLayout<K> {
  const keys = Object.keys(columns) as K[]
  const specs = keys.map((key) => columns[key])
  const kinds = specs.map((spec) => spec.kind)
  const full = { ...evenTableColumnLayout(kinds), ...evenGapLayout(specs, MARKET_TABLE_TIER_PX.xl) }
  const shows = (spec: TableColumnSpec, tier: TableFitTier) =>
    spec.from === undefined || BREAKPOINT_RANK[spec.from] <= TIER_RANK[tier]

  const columnVars: CssVars[] = specs.map(() => ({}))
  const rounding: string[][] = specs.map(() => [])
  const tableVars: CssVars = {}
  const minWidths = { sm: full.minWidth, md: full.minWidth, lg: full.minWidth }
  for (const tier of FIT_TIERS) {
    const shown = specs.flatMap((spec, index) => (shows(spec, tier) ? [index] : []))
    const first = shown[0]
    const last = shown.at(-1)
    if (first === undefined || last === undefined) continue
    let widths: string[]
    if (tier === "phone") {
      widths = phoneWidths(shown.map((index) => specs[index]), phoneRowPx)
    } else {
      const layout =
        (tier === "lg" ? evenGapLayout(shown.map((index) => specs[index]), MARKET_TABLE_TIER_PX.lg) : null) ??
        evenTableColumnLayout(shown.map((index) => kinds[index]))
      widths = layout.widths
      minWidths[tier] = layout.minWidth
      tableVars[`--table-min-${tier}`] = `${layout.minWidth}px`
    }
    shown.forEach((columnIndex, position) => {
      columnVars[columnIndex][`--table-col-${tier}`] = widths[position] ?? "auto"
    })
    rounding[first].push(TIER_ROUNDED_START[tier])
    rounding[last].push(TIER_ROUNDED_END[tier])
  }

  const hidden = specs.map((spec) => (spec.from ? TABLE_HIDDEN_BELOW[spec.from] : ""))
  const cell = {} as Record<K, string>
  const header = {} as Record<K, string>
  keys.forEach((key, index) => {
    cell[key] = hidden[index]
    header[key] = [hidden[index], ...rounding[index]].filter(Boolean).join(" ")
  })
  return {
    ...full,
    fit: { columnVars, columnClasses: hidden, tableVars, minWidths },
    cell,
    header,
  }
}

export function fittedTableLayouts<K extends string, D extends K>(
  columns: Readonly<Record<K, TableColumnSpec>>,
  optional: D,
): { full: FittedTableLayout<K>; without: FittedTableLayout<Exclude<K, D>> } {
  const kept = Object.fromEntries(Object.entries(columns).filter(([key]) => key !== optional))
  return {
    full: fittedTableLayout(columns),
    without: fittedTableLayout(kept as Record<Exclude<K, D>, TableColumnSpec>),
  }
}

export const TABLE_PHONE_FIGURE_CELL = "max-sm:pl-0 max-sm:pr-3 max-sm:text-right"

export const TABLE_PHONE_SUBLINE = "mt-0.5 text-xs font-normal tabular-nums tracking-normal text-muted-foreground sm:hidden"

/** Phone (< md) column widths. Phones show the same tables as desktop, so the percentages above (tuned for a 1120px row) would leave a ~240px pinned column on a 351px screen. */
export const TABLE_COLUMN_PHONE_CLASS: Record<TableColumnKind, string> = {
  index: "max-md:hidden",
  indexCompact: "max-md:hidden",
  identity: "max-md:!w-[204px]",
  identityCompact: "max-md:!w-[204px]",
  identityCompactIndexed: "max-md:!w-[204px]",
  identityMarket: "max-md:!w-[204px]",
  amount: "max-md:!w-[136px]",
  rate: "max-md:!w-[104px]",
  feeRate: "max-md:!w-[116px]",
  ring: "max-md:!w-[124px]",
  actionMore: "max-md:!w-[156px]",
  compact: "max-md:!w-[104px]",
  metric: "max-md:!w-[136px]",
  even: "max-md:!w-[124px]",
  metricWide: "max-md:!w-[176px]",
  gauge: "max-md:!w-[164px]",
  action: "max-md:!w-[148px]",
  actionCompact: "max-md:!w-[140px]",
  actionPhone2: "max-md:!w-[212px]",
  actions2: "max-md:!w-[212px]",
  arrow: "max-md:!w-[64px]",
}

export const TABLE_INDEX_PHONE_HIDDEN = "max-md:hidden"

export const TABLE_DASHBOARD_INDEX_PADDING = "pl-6 pr-1"

/** A list section's sticky title bar (Borrow's Spokes, Earn's asset groups): flush under the site header (56px, 48px from lg), on the page's opaque background with square corners, so no row scrolling under it shows above or beside it. */
export const SECTION_STICKY_BAR_CLASS = "sticky top-14 z-20 bg-background lg:top-12"

/** Row action pill: one minimum width so Pledge / Deposit / Borrow line up; Portfolio's 88px on every page. */
export const TABLE_ACTION_BUTTON = "w-auto min-w-[88px] shrink-0 justify-center"

export const TABLE_FIXED = "w-full table-fixed border-separate border-spacing-0"

/** The cell keeps an opaque page background so scrolled columns pass underneath it; row hover is the same inset band as every cell, painted over that opaque fill (a translucent `bg-hover` fill would let the scrolled content show through). */
const TABLE_STICKY_BODY =
  "sticky z-[1] bg-background bg-center bg-no-repeat bg-[length:100%_calc(100%-14px)] group-hover:[background-image:linear-gradient(hsl(var(--hover-overlay)),hsl(var(--hover-overlay)))]"
const TABLE_STICKY_HEADER = "sticky z-[2] bg-table-header"

/** Classes for the pinned identity cell. No divider line: the opaque background alone marks the edge. */
export function tableStickyCell(part: "header" | "body"): string {
  return `${part === "header" ? TABLE_STICKY_HEADER : TABLE_STICKY_BODY} left-0 max-md:!pl-3 max-md:!pr-2`
}
