/** A table as a reply writes one in markdown: two or more lines fenced in pipes. */
export const MARKDOWN_TABLE = /(?:^[ \t]*\|.*\|[ \t]*(?:\r?\n|$)){2,}/gm

/** Every table line, a half-written one too: an answer still being written draws no table. */
export const UNFINISHED_TABLE = /^[ \t]*\|.*(?:\r?\n|$)/gm

/** A table as an answer still being written has it: its whole lines and the half-written row at the very end. */
export const WRITTEN_TABLE = new RegExp(String.raw`${MARKDOWN_TABLE.source}(?:[ \t]*\|[^\n]*(?![\s\S]))?`, "gm")

/** A cell as it reads: no link, bold or code marks. */
const plainCell = (cell: string) => cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").trim()

/**
 * Whether a card the saved answer brings may take this table's place: every row leads with a market ("USDC",
 * "WETH / USDT") or the table lists governance proposals. While the answer is still unsaved such a table waits, so it
 * never shows and then makes way; a table with no row yet waits for its first one to tell.
 */
export function cardMayTakeTable(block: string, leadsWithMarket: (name: string) => boolean): boolean {
  const lines = block.trim().split(/\r?\n/)
  const header = lines[0] ?? ""
  const names = lines
    .slice(2)
    .filter((line) => line.trim().endsWith("|"))
    .map((line) => plainCell(line.split("|")[1] ?? ""))
  if (names.length === 0) return true
  if (/proposal/i.test(header) || /^\|?\s*(#|id)\s*\|/i.test(header)) return true
  return names.every((name) => name !== "" && leadsWithMarket(name))
}
