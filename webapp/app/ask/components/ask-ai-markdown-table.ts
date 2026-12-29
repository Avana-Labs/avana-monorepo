/** A table as a reply writes one in markdown: two or more lines fenced in pipes. */
export const MARKDOWN_TABLE = /(?:^[ \t]*\|.*\|[ \t]*(?:\r?\n|$)){2,}/gm
