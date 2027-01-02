import { evenGapColWidths, IDENTITY_FLOOR_PX, type EvenGapColumn, type EvenGapRole } from "@/app/lib/ui/even-column-gaps"

/**
 * Canonical desktop table geometry and typography: the app's one table format, the Loop markets table's rows: a
 * 34px header strip with 13px muted labels, 66px rows, 15px text over 13px muted captions, 32px icons.
 * Callers add horizontal padding (px-4 / ps-6 / pe-5) and `text-end` for numeric columns. Every side is a logical one
 * (start/end, never left/right), so a right-to-left page mirrors the whole table, header labels over their cells.
 */
export const TABLE_BASE = "text-[12px]"

export const TABLE_HEADER_CELL =
  "bg-table-header text-[13px] font-normal normal-case tracking-normal text-muted-foreground"

/**
 * The one header strip every data table uses: a 34px band, 6px over and under its label, with
 * rounded ends and 13px regular sentence-case muted labels that never wrap. Header cells add
 * only their horizontal padding (the same as their body cells) and `text-end` on numeric
 * columns. When a column hidden at some breakpoint leaves a middle cell at the strip's edge, that
 * cell rounds itself for that breakpoint (e.g. `max-md:rounded-e-lg`). The cells carry the
 * background (not the row) so the rounded ends stay round; the table needs
 * `border-separate border-spacing-0`, since cells of a collapsed table ignore border-radius.
 * Its labels start at the reading side: left, and right on a right-to-left page, over their cells. The row names
 * both sides rather than `text-start`: "start" is text-align's initial value, under which a browser centres every
 * `<th>`.
 */
export const TABLE_HEADER_ROW =
  "h-[34px] text-left rtl:text-right text-[13px] text-muted-foreground [&>th]:h-[34px] [&>th]:py-1.5 [&>th]:whitespace-nowrap [&>th]:bg-table-header [&>th]:align-middle [&>th]:text-[13px] [&>th]:font-normal [&>th]:!normal-case [&>th]:tracking-normal [&>th]:text-muted-foreground [&>th:first-child]:rounded-s-lg [&>th:last-child]:rounded-e-lg"

/** Sort direction of a sortable column. */
export type TableSortDirection = "asc" | "desc"

/** `aria-sort` for a sortable header cell. */
export function tableAriaSort(active: boolean, direction: TableSortDirection): "ascending" | "descending" | "none" {
  if (!active) return "none"
  return direction === "asc" ? "ascending" : "descending"
}

/** Header labels keep their sentence case (the Loop table's style). */
export function formatTableHeaderLabel(label: string): string {
  return label
}

/** A body row: the Loop table's 66px, room for a 32px icon beside two lines of text. */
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

/** Secondary line under a primary value (symbol, venue, USD sub-line). Dark: white 50% keeps 4.5:1 on the page and on cards. */
export const TABLE_CELL_SECONDARY = `${TABLE_CELL_SECONDARY_UNCOLORED} text-muted-foreground dark:text-white/50`

/** Caption under a stacked metric (per day, liquidation value). */
export const TABLE_CELL_CAPTION = `${TABLE_CELL_CAPTION_UNCOLORED} text-muted-foreground dark:text-white/50`

/** Inline numeric metric with tabular alignment. Keep amount + symbol on one line. */
export const TABLE_CELL_NUMERIC = `${TABLE_CELL_PRIMARY} tabular-nums whitespace-nowrap`

/** Index column (#) in numbered tables: the 1-based row number in muted text. */
export const TABLE_CELL_INDEX = "align-middle text-[15px] font-normal tabular-nums text-muted-foreground"

/**
 * Leading `#` column for tables outside the shared column layout (the Loop table's): 48px wide
 * and hidden on phones. `TABLE_INDEX_COL` goes on the `<col>`, `TABLE_INDEX_HEADER` on the
 * `<th>` and `TABLE_INDEX_BODY` on each row's `<td>`.
 */
export const TABLE_INDEX_COL = "hidden w-12 sm:table-column"
export const TABLE_INDEX_HEADER = "hidden ps-4 pe-2 sm:table-cell"
export const TABLE_INDEX_BODY = `hidden ps-4 pe-2 sm:table-cell ${TABLE_CELL_INDEX}`

/**
 * The `#` column of a detail or Portfolio table, phones included (those tables take the list
 * tables' phone look, `#` · name · one figure): 28px hugging the table's starting edge on a phone, 48px from sm.
 */
export const PHONE_INDEX_COL = "w-7 sm:w-12"
export const PHONE_INDEX_HEADER = "ps-1 pe-0 sm:ps-4 sm:pe-2"
export const PHONE_INDEX_BODY = `ps-1 pe-0 sm:ps-4 sm:pe-2 ${TABLE_CELL_INDEX}`

/**
 * The phone figure column a detail table once kept beside the name on phones (its menu picking which figure to show).
 * Phones now show every figure column and slide the table under its locked name (`TABLE_PIN_BODY`), so it never shows.
 */
export const PHONE_FIGURE_HEADER = "hidden"
export const PHONE_FIGURE_BODY = "hidden"

/** Standard data cell padding, for a 66px row. */
export const TABLE_CELL_PADDING = "py-2 px-4"

/** First column padding when it holds row identity. */
export const TABLE_CELL_PADDING_LEADING = "py-2 ps-6 pe-3"

/**
 * The `#` cell and header on a phone (phones number their rows): a narrow column hugging the
 * table's starting edge, the asset right after it.
 */
export const TABLE_PHONE_INDEX_CELL = "max-sm:ps-1 max-sm:pe-0"

/** Trailing data column padding. */
export const TABLE_CELL_PADDING_TRAILING = "py-2 px-4 pe-5"

/**
 * Shared table row hover for lend, borrow, and dashboard tables: a band 7px shorter than the row at top and bottom
 * (52px in a 66px row), not the whole row (the hover was far taller than the row's content). The row's
 * height and spacing stay; only the painted band is inset. Painted as a background image so an opaque cell (the pinned
 * column) keeps its own fill under it.
 */
export const TABLE_ROW_HOVER_BAND =
  "bg-center bg-no-repeat bg-[length:100%_calc(100%-14px)] group-hover:[background-image:linear-gradient(hsl(var(--hover-overlay)),hsl(var(--hover-overlay)))]"
export const TABLE_ROW_HOVER_BG = TABLE_ROW_HOVER_BAND
export const TABLE_ROW_HOVER_LEFT = TABLE_ROW_HOVER_BG
export const TABLE_ROW_HOVER_RIGHT = TABLE_ROW_HOVER_BG

/**
 * Column kinds shared by every desktop table, with the width (px, padding included) each one
 * needs to show its content without truncating. One kind = one width everywhere, so an APY
 * column on Lend is as wide as the APY column on Borrow.
 */
export const TABLE_COLUMN_MIN_PX = {
  /** `#` row index (one or two digits): narrow, so a market list's asset name fits whole on its one line. */
  index: 44,
  /** `#` row index in the narrower dashboard column (pairs with `identityCompactIndexed`). */
  indexCompact: 48,
  /** Asset / pool / loop identity (icon + two text lines). Pinned while the rest scrolls. */
  identity: 264,
  /** Identity in the narrower dashboard column. Pinned like `identity`. */
  identityCompact: 248,
  /**
   * `identityCompact` after a leading `indexCompact` column: the index takes the identity's old
   * 24px leading inset, so the pair adds only 4px and every dashboard table still fits its column.
   */
  identityCompactIndexed: 204,
  /**
   * Market list identity (Earn, Borrow, Loop): the widest name on its one line ("Coinbase Wrapped ETH", never wrapped to
   * a third line) plus one even gap, so Asset isn't a wide void.
   */
  identityMarket: 222,
  /** Short single value: APY, fees, LTV, leverage, premium. */
  compact: 104,
  /** Token amount over a USD sub-line. */
  metric: 136,
  /**
   * A market list's figure column when every figure column shares one width (Earn and Borrow: Wallet balance, APY,
   * totals, Utilization, Available), so the gaps between them are even, as in Aave's tables, and five fit at 1280.
   */
  even: 124,
  /**
   * Market lists (Earn, Borrow, Loop) size each figure column to its widest content plus one even gap, measured at
   * 1440: a token amount over USD ("52.49K EURC"), a short rate ("4.99%"), a utilization ring ("67%").
   */
  amount: 156,
  rate: 100,
  /**
   * Borrow's "Fee APY", once "Fee APY (24h)" ("Gebühren-APY (24 Std.)", 169px at 13px with its padding, wrapped to two
   * lines in 11 languages). Desktop tiers now give it the even figure width; the phone tier and tableColumnLayout still use this weight.
   */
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

/**
 * Kinds whose share of the table is taken from a reference width instead of the table's own
 * mix of columns. Every table on a page shares that reference, so the index, identity, and
 * action columns (and the pinned column's edge) land in the same place on every table; only the
 * data columns in between vary.
 */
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

/** Smallest width an anchor column may shrink to before the table scrolls instead. */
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

/**
 * Dashboard main column beside the activity rail at the 1120px page width: 1120 - 360 (rail) - 48 (gap). The Dashboard's
 * gap is 48px rather than the detail pages' 80px so its widest tables (wallet tokens, LP supplies) fit without scrolling.
 */
export const DASHBOARD_TABLE_REFERENCE_PX = 712

export type TableColumnLayout = {
  /** Column kinds, in order (drives the phone widths in `TABLE_COLUMN_PHONE_CLASS`). */
  kinds: readonly TableColumnKind[]
  /** Table min-width in px — the table fits its container above this and scrolls below it. */
  minWidth: number
  /** Per-column `<col>` widths as percentages. */
  widths: string[]
  /** Set by `fittedTableLayout`: the table drops columns below xl instead of scrolling (`ScrollableTable` applies it). */
  fit?: TableFit
}

/**
 * Turns an ordered list of column kinds into a `table-fixed` layout (percentages only — browsers
 * ignore `calc()` in column widths). Anchor kinds take `px / referenceWidth` of the table; data
 * columns split the rest in proportion to their minimums. `minWidth` is the narrowest width at
 * which every data column still gets its minimum and every anchor its floor.
 */
export function tableColumnLayout(
  kinds: readonly TableColumnKind[],
  {
    referenceWidth = MARKET_TABLE_REFERENCE_PX,
    upperWidth,
  }: {
    referenceWidth?: number
    /**
     * A fitted tier's widest row (just under the next breakpoint's). Given, each anchor takes no more than its own width
     * there, but never less than its floor at `referenceWidth`, so at the wide end of a tier the freed room goes to the
     * data columns instead of widening the action column into an empty gap before its button.
     */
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

/**
 * Every figure column of a desktop data table, at one width. Wide enough for
 * a token amount over its USD line ("52.49K EURC") and an English heading on one line with its sort arrow; the market
 * lists' longest row (Borrow's collateral pools, five figures beside the pair at its floor) still fits whole in the
 * 1120px column at xl and the 983px row at lg.
 */
export const TABLE_FIGURE_PX = 132

/**
 * One even column system: the # and the row's action columns keep their fixed widths, every figure column takes
 * the same `figurePx`, and the identity (Asset) column takes what is left, never less than its floor (its name truncates
 * on one line). Widths are px with the identity column `auto`, so in a `table-fixed` table the figures stay equal and
 * the identity column alone grows with the row. `minWidth` is the row at which the identity column reaches its floor.
 */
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

/** A column's part in `evenGapWidths`: the # and the row's buttons keep their widths, the pair column and figures share the gaps. */
export function evenGapRole(kind: TableColumnKind | undefined): EvenGapRole {
  if (!kind) return "figure"
  if (kind.startsWith("index") || kind.startsWith("action") || kind === "arrow") return "fixed"
  if (kind.startsWith("identity")) return "identity"
  return "figure"
}

/** Columns whose content widths are known, laid out with even gaps for a row of `rowPx`; null when any is unknown. */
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

/** Tailwind's breakpoints, as a fitted table uses them: sm 640, md 768, lg 1024, xl 1280. */
export type TableBreakpoint = "sm" | "md" | "lg" | "xl"

/** The widths a fitted table lays out for below xl (from xl it is the full `tableColumnLayout` table). */
export type TableFitTier = "phone" | "sm" | "md" | "lg"

const FIT_TIERS: readonly TableFitTier[] = ["phone", "sm", "md", "lg"]
const TIER_RANK: Record<TableFitTier, number> = { phone: 0, sm: 1, md: 2, lg: 3 }
const BREAKPOINT_RANK: Record<TableBreakpoint, number> = { sm: 1, md: 2, lg: 3, xl: 4 }
const IDENTITY_KINDS: ReadonlySet<TableColumnKind> = new Set(["identity", "identityCompact", "identityCompactIndexed", "identityMarket"])

/** Hides a fitted table's column below a breakpoint (on its `<col>`, `<th>` and `<td>`s). Literal for Tailwind. */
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

/**
 * The narrowest row a market page gives its tables from each breakpoint up: the viewport less a 17px classic
 * scrollbar and the container's 12px gutters (640 → 599, 768 → 727, 1024 → 983), and the 1120px content column
 * from xl. A fitted table's columns at each breakpoint fit these.
 */
export const MARKET_TABLE_TIER_PX: Readonly<Record<TableBreakpoint, number>> = {
  sm: 599,
  md: 727,
  lg: 983,
  xl: MARKET_TABLE_REFERENCE_PX,
}

/**
 * One column of a fitted table (`fittedTableLayout`).
 * - `kind`: its width, as in `tableColumnLayout`.
 * - `from`: the breakpoint it shows from at lg and up; it is hidden below that there. Below lg every figure column
 *   shows (the table slides); a button column stays hidden below its `from`.
 * - `phonePx`: unused since phones show every figure column at its full width (kept so callers need not change).
 * - `contentPx`: the widest content of the pair column or a figure column, its padding included. With one on each of
 *   them, the table has even gaps from lg (`evenGapWidths`), the same before and after its numbers arrive.
 */
export type TableColumnSpec = { kind: TableColumnKind; from?: TableBreakpoint; phonePx?: number; contentPx?: number }

type CssVars = Record<`--${string}`, string>

/** A fitted table's layout below xl; `ScrollableTable` applies it to the `<col>`s and the table. */
export type TableFit = {
  /** Per column: its width on phones and at sm, md and lg where it shows (`--table-col-<tier>`). */
  columnVars: ReadonlyArray<Readonly<CssVars>>
  /** Per column: the class hiding its `<col>` below its breakpoint ("" when it always shows). */
  columnClasses: readonly string[]
  /** The table's min width on phones and at sm, md and lg (`--table-min-<tier>`); below lg a wider row slides. */
  tableVars: Readonly<CssVars>
  /** The same min widths in px. */
  minWidths: Readonly<Record<TableFitTier, number>>
}

export type FittedTableLayout<K extends string> = TableColumnLayout & {
  fit: TableFit
  /** Per column: the classes for its `<td>`s (hidden below its breakpoint). */
  cell: Readonly<Record<K, string>>
  /** Per column: the classes for its `<th>`: the cell's, plus the strip's rounded end where it starts or ends the row. */
  header: Readonly<Record<K, string>>
}

/** `<col>` widths of a fitted table below xl (its inline width is the xl one). Literal for Tailwind. */
export const TABLE_FIT_COL_CLASS =
  "max-sm:!w-[var(--table-col-phone)] sm:max-md:!w-[var(--table-col-sm)] md:max-lg:!w-[var(--table-col-md)] lg:max-xl:!w-[var(--table-col-lg)]"

/** A fitted table's min width below xl (its inline min width is the xl one). Literal for Tailwind. */
export const TABLE_FIT_MIN_WIDTH_CLASS =
  "max-sm:!min-w-[var(--table-min-phone)] sm:max-md:!min-w-[var(--table-min-sm)] md:max-lg:!min-w-[var(--table-min-md)] lg:max-xl:!min-w-[var(--table-min-lg)]"

/**
 * Below lg every table keeps its columns and slides inside its own box, the page never: the box scrolls sideways
 * (`TABLE_SLIDE_BOX` on the scroller, its scrollbar hidden) and clips the table, so the page's width never grows with
 * it. From lg it is a plain box and the table fits it whole.
 */
export const TABLE_SLIDE_BOX =
  // Positioned, so it clips a screen-reader-only label (absolute) too: one escaping it widened the page.
  "slide-fade-edge max-lg:relative max-lg:overflow-x-auto max-lg:overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"

/**
 * The locked first column's fill: the surface the table sits on (the page's, unless a card sets `--table-pin-bg` to
 * its own), opaque, so the sliding cells pass under it unseen in light and dark.
 */
export const TABLE_PIN_FILL = "bg-[hsl(var(--table-pin-bg,var(--background)))]"

/** The thin line after the locked first column below lg, on its end side in either direction. */
export const TABLE_PIN_DIVIDER =
  "max-lg:shadow-[inset_-1px_0_0_hsl(var(--border))] max-lg:rtl:shadow-[inset_1px_0_0_hsl(var(--border))]"

/**
 * A table's first cell (header and body) below lg: locked at the starting edge (`inset-inline-start: 0`, so the right
 * edge on a right-to-left page) over the sliding cells, its own opaque fill, a thin line after it. The header cell
 * keeps the strip's fill (`TABLE_PIN_HEADER`). From lg nothing slides, so nothing changes there.
 */
export const TABLE_PIN_BODY =
  "max-lg:sticky max-lg:start-0 max-lg:z-[1] max-lg:bg-[hsl(var(--table-pin-bg,var(--background)))] max-lg:shadow-[inset_-1px_0_0_hsl(var(--border))] max-lg:rtl:shadow-[inset_1px_0_0_hsl(var(--border))]"
export const TABLE_PIN_HEADER =
  "max-lg:sticky max-lg:start-0 max-lg:z-[2] max-lg:bg-table-header max-lg:shadow-[inset_-1px_0_0_hsl(var(--border))] max-lg:rtl:shadow-[inset_1px_0_0_hsl(var(--border))]"

/** Width of the locked identity column on a phone: the icons and a pair's whole name ("USDC / DAI / USDT"), the rest of the row slides beside it. */
export const PHONE_PIN_PX = 210

/** Whether a fitted column shows at a tier: below lg every figure column shows (the table slides instead). */
function showsAtTier(spec: TableColumnSpec, tier: TableFitTier): boolean {
  if (spec.from === undefined) return true
  if (tier !== "lg" && evenGapRole(spec.kind) === "figure") return true
  return BREAKPOINT_RANK[spec.from] <= TIER_RANK[tier]
}

/** The breakpoint a button column shows from (figure columns show below lg whatever their `from`). */
function fittedShownFrom(spec: TableColumnSpec): TableBreakpoint | undefined {
  if (spec.from === undefined || evenGapRole(spec.kind) === "figure") return undefined
  return spec.from
}

/** The class hiding a fitted column where it does not show: a button column below its `from`; a figure only at lg when it shows from xl. */
function fittedHiddenClass(spec: TableColumnSpec): string {
  if (spec.from === undefined) return ""
  if (evenGapRole(spec.kind) === "figure") return spec.from === "xl" ? "lg:max-xl:hidden" : ""
  return TABLE_HIDDEN_BELOW[spec.from]
}

/**
 * Whether a fitted column is drawn at a window tier: the script twin of its `cell` classes, for a table that leaves a
 * hidden column out of the DOM. Unknown (the server, hydration) draws it.
 */
export function fittedColumnDrawn(tier: "phone" | TableBreakpoint | null, spec: TableColumnSpec): boolean {
  if (tier === null || spec.from === undefined) return true
  if (evenGapRole(spec.kind) === "figure") return tier !== "lg" || spec.from !== "xl"
  const from = fittedShownFrom(spec)
  return from === undefined || (tier !== "phone" && BREAKPOINT_RANK[from] <= BREAKPOINT_RANK[tier])
}

/**
 * A fitted table: the full `evenTableColumnLayout` table from xl, the columns whose `from` has been reached at lg (each
 * tier's min width fits its narrowest row, `MARKET_TABLE_TIER_PX`, so no column is cut), and below lg every figure
 * column, at their full widths: the table slides inside its box under its locked identity column rather
 * than dropping them. Only a row's button columns keep their own `from` (phones take them in the bottom bar). Put
 * `cell.<key>` on a column's `<td>`s and `header.<key>` on its `<th>`; the keys keep their order. Pass the result to
 * `ScrollableTable`.
 */
export function fittedTableLayout<K extends string>(
  columns: Readonly<Record<K, TableColumnSpec>>,
): FittedTableLayout<K> {
  const keys = Object.keys(columns) as K[]
  const specs = keys.map((key) => columns[key])
  const kinds = specs.map((spec) => spec.kind)
  const full = { ...evenTableColumnLayout(kinds), ...evenGapLayout(specs, MARKET_TABLE_TIER_PX.xl) }
  const shows = showsAtTier

  const columnVars: CssVars[] = specs.map(() => ({}))
  const rounding: string[][] = specs.map(() => [])
  const tableVars: CssVars = {}
  const minWidths = { phone: full.minWidth, sm: full.minWidth, md: full.minWidth, lg: full.minWidth }
  for (const tier of FIT_TIERS) {
    const shown = specs.flatMap((spec, index) => (shows(spec, tier) ? [index] : []))
    const first = shown[0]
    const last = shown.at(-1)
    if (first === undefined || last === undefined) continue
    let widths: string[]
    if (tier === "phone") {
      // The identity column locks at a phone's width and every figure keeps its full one beside it.
      const shownKinds = shown.map((index) => kinds[index])
      const layout = evenTableColumnLayout(shownKinds)
      widths = shownKinds.map((kind, position) => (IDENTITY_KINDS.has(kind) ? `${PHONE_PIN_PX}px` : layout.widths[position]))
      const pinned = shownKinds.filter((kind) => IDENTITY_KINDS.has(kind)).length
      const phoneMin = layout.minWidth - shownKinds.reduce(
        (sum, kind) => sum + (IDENTITY_KINDS.has(kind) ? (ANCHOR_FLOOR_PX[kind] ?? TABLE_COLUMN_MIN_PX[kind]) : 0),
        0,
      ) + pinned * PHONE_PIN_PX
      minWidths.phone = phoneMin
      tableVars["--table-min-phone"] = `${phoneMin}px`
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

  const hidden = specs.map(fittedHiddenClass)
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

/**
 * A fitted table with and without one column: the market lists show their Wallet balance column only to a connected
 * wallet, and a guest's table shares that room among the rest. Each kept column's `cell` and `header` classes are the
 * same in both, so rows use `full.cell`; only the `<colgroup>` (the layout `ScrollableTable` gets) and the column count
 * change.
 */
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

/**
 * The column phones once kept beside the identity. Phones now show every figure column at its own sides (the table
 * slides), so it adds nothing.
 */
export const TABLE_PHONE_FIGURE_CELL = ""

/** The second figure once shown under the phone figure. Its own column shows on phones now, so it never does. */
export const TABLE_PHONE_SUBLINE = "hidden"

/**
 * Phone (< md) column widths. Phones show the same tables as desktop, so the percentages above
 * (tuned for a 1120px row) would leave a ~240px pinned column on a 351px screen. Below md each
 * column takes a fixed px width instead (`!` beats the inline percentage), the identity column
 * narrows so a column and a half of data stays visible beside it, and the `#` column is hidden.
 * Literal class names so Tailwind can see them.
 */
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

/** Hides the `#` cells on phones (pair with the `index` column's `max-md:hidden`). */
export const TABLE_INDEX_PHONE_HIDDEN = "max-md:hidden"

/** `#` header and body padding in an `indexCompact` column (48px: a 24px inset, room for "10"). */
export const TABLE_DASHBOARD_INDEX_PADDING = "ps-6 pe-1"

/**
 * A list section's sticky title bar (Borrow's Spokes, Earn's asset groups): flush under the site header (56px, 48px
 * from lg) and, from md, under the pinned network strip (--notice-band), on the page's opaque background with square corners, so no row scrolling under it shows above or beside
 * it. Each bar sticks inside its own section, so one is pinned at a time.
 */
export const SECTION_STICKY_BAR_CLASS =
  "sticky top-14 z-20 bg-background md:top-[calc(3.5rem+var(--notice-band,0px))] lg:top-[calc(3rem+var(--notice-band,0px))]"

/**
 * Row action pill: one minimum width so Pledge / Deposit / Borrow line up; Portfolio's 88px on every page.
 * A longer label ("Verpfänden") widens it into the gap before it and keeps its padding: it was squeezed back to 88px.
 */
export const TABLE_ACTION_BUTTON = "w-auto min-w-[88px] shrink-0 justify-center"

/** Table element classes for the shared layout (pair with `style={{ minWidth }}`). */
export const TABLE_FIXED = "w-full table-fixed border-separate border-spacing-0"

/**
 * Pinned identity column. The cell keeps an opaque fill (the page's, or its card's `--table-pin-bg`) so scrolled
 * columns pass underneath it; row hover is the same inset band as every cell, painted over that opaque fill (a
 * translucent `bg-hover` fill would let the scrolled content show through).
 */
const TABLE_STICKY_BODY =
  "sticky z-[1] bg-[hsl(var(--table-pin-bg,var(--background)))] bg-center bg-no-repeat bg-[length:100%_calc(100%-14px)] group-hover:[background-image:linear-gradient(hsl(var(--hover-overlay)),hsl(var(--hover-overlay)))]"
const TABLE_STICKY_HEADER = "sticky z-[2] bg-table-header"

/**
 * Classes for the pinned identity cell. It sticks at the starting edge: a leading `#` column scrolls away underneath
 * it, then the data columns slide under it; below lg, where the table slides, a thin line marks its end
 * (`TABLE_PIN_DIVIDER`).
 */
export function tableStickyCell(part: "header" | "body"): string {
  // Tighter side padding on phones: the pinned column is narrow there.
  return `${part === "header" ? TABLE_STICKY_HEADER : TABLE_STICKY_BODY} start-0 max-md:!ps-3 max-md:!pe-2 ${TABLE_PIN_DIVIDER}`
}
