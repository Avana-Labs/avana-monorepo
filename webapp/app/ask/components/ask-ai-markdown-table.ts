/** A table as a reply writes one in markdown: two or more lines fenced in pipes. */
export const MARKDOWN_TABLE = /(?:^[ \t]*\|.*\|[ \t]*(?:\r?\n|$)){2,}/gm

/** Every table line, a half-written one too: an answer still being written draws no table. */
export const UNFINISHED_TABLE = /^[ \t]*\|.*(?:\r?\n|$)/gm
