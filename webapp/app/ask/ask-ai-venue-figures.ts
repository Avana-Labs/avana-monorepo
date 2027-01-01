import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { MARKDOWN_TABLE } from "./components/ask-ai-markdown-table"

/** The Borrow pages' own words for the two figures: the Borrowable list's "Available" and the collateral list's "Total Pledged". */
export const VENUE_AVAILABLE = "Available"
export const VENUE_PLEDGED = "Total Pledged"

type VenueFigures = { availableUsd?: number; pledgedUsd?: number }
type Venue = { spoke: string; collateral: string; figures: VenueFigures }

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {})
/** A name as it compares: letters and digits only, lower case ("Uniswap v3 Stable" and "uniswap-v3 stable" agree). */
const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "")
const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))
const plainCell = (cell: string) => cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`_]/g, "").trim()

/** As the market lists write dollars: to the cent under $10,000, compact from there, in the currency the viewer picked (as the holdings card). */
const shownUsd = (value: number | undefined) =>
  value === undefined ? "—" : Math.abs(value) < 10_000 ? formatActionUsd(value, { exact: true }) : formatActionUsd(value, { compact: true })

/**
 * Each venue of the LP markets an answer's reads hold ("Uniswap v3 Stable" for USDC / USDT): the LP pledged there and
 * what its assets have left to lend, added up over the assets it lends against that LP.
 */
export function venuesOf(results: ReadonlyArray<{ kind?: string; payload: unknown }> | undefined): Venue[] {
  const venues = new Map<string, Venue>()
  // An asset counted once, however many reads hold it.
  const counted = new Set<string>()
  for (const entry of results ?? []) {
    if (entry.kind !== "market" && entry.kind !== "pool") continue
    // The read's own rows, and the LP venue rows the answer is saved with when the read holds none.
    const { markets, lpVenues } = asRecord(entry.payload)
    for (const row of [markets, lpVenues].flatMap((rows) => (Array.isArray(rows) ? rows : [])).map(asRecord)) {
      const collateral = typeof row.collateral === "string" ? row.collateral.trim() : ""
      const [spoke = "", ...rest] = typeof row.venueLabel === "string" ? row.venueLabel.split(" · ") : []
      if (!collateral || !spoke.trim() || rest.length === 0) continue
      const id = `${key(spoke)}|${key(collateral)}`
      const venue = venues.get(id) ?? { spoke: spoke.trim(), collateral, figures: {} }
      if (finite(row.pledgedUsd) && venue.figures.pledgedUsd === undefined) venue.figures.pledgedUsd = row.pledgedUsd
      const asset = `${id}|${typeof row.name === "string" ? row.name : typeof row.slug === "string" ? row.slug : counted.size}`
      if (finite(row.availableUsd) && !counted.has(asset)) {
        counted.add(asset)
        venue.figures.availableUsd = (venue.figures.availableUsd ?? 0) + row.availableUsd
      }
      venues.set(id, venue)
    }
  }
  return [...venues.values()]
}

const cellsOf = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|")

/** The venue a row names, of the LP the table or the row names when a venue takes more than one. */
function venueFor(name: string, context: ReadonlySet<string>, venues: readonly Venue[]): Venue | undefined {
  const named = key(name)
  if (!named) return undefined
  const spokes = venues.filter((venue) => named.startsWith(key(venue.spoke)))
  const longest = Math.max(0, ...spokes.map((venue) => key(venue.spoke).length))
  const same = spokes.filter((venue) => key(venue.spoke).length === longest)
  if (same.length <= 1) return same[0]
  const ofPair = same.filter((venue) => [...words(venue.collateral)].every((token) => context.has(token)))
  return ofPair.length === 1 ? ofPair[0] : undefined
}

function withFigures(block: string, venues: readonly Venue[]): string {
  const ending = /\r?\n$/.exec(block)?.[0] ?? ""
  const lines = block.replace(/\r?\n$/, "").split(/\r?\n/)
  if (lines.length < 3) return block
  const header = cellsOf(lines[0]!)
  const rows = lines.slice(2).map(cellsOf)
  const headerWords = words(plainCell(header[0] ?? ""))
  const found = rows.map((cells) => {
    const name = plainCell(cells[0] ?? "")
    return venueFor(name.split("·")[0]!, new Set([...headerWords, ...words(name)]), venues)
  })
  // Only a table of venues, every row one of them: any other table stays as written.
  if (found.some((venue) => !venue)) return block
  const has = (pattern: RegExp) => header.some((cell) => pattern.test(plainCell(cell)))
  const added = [
    { label: VENUE_AVAILABLE, figure: (figures: VenueFigures) => figures.availableUsd, written: has(/availab|liquidit/i) },
    { label: VENUE_PLEDGED, figure: (figures: VenueFigures) => figures.pledgedUsd, written: has(/pledg/i) },
  ].filter((column) => !column.written && found.some((venue) => column.figure(venue!.figures) !== undefined))
  if (!added.length) return block
  const join = (cells: readonly string[]) => `| ${cells.map((cell) => cell.trim()).join(" | ")} |`
  const out = [
    join([...header, ...added.map((column) => column.label)]),
    join([...cellsOf(lines[1]!), ...added.map(() => "---:")]),
    ...rows.map((cells, index) => join([...cells, ...added.map((column) => shownUsd(column.figure(found[index]!.figures)))])),
  ]
  return `${out.join(ending || "\n")}${ending}`
}

/**
 * A table of an LP's venues the reply wrote ("USDC / USDT venue | Max LTV | Liquidation at") gains what each venue has
 * left to lend and the LP pledged there, from the rows the answer was written from; a figure no venue has adds no column.
 */
export function withVenueFigures(text: string, results: ReadonlyArray<{ kind?: string; payload: unknown }> | undefined): string {
  const venues = venuesOf(results)
  if (!venues.length || !text.includes("|")) return text
  return text.replace(MARKDOWN_TABLE, (block) => withFigures(block, venues))
}
