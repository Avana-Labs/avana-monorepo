/**
 * Links already saved in the database keep the address their page had when they were written: a notification's receipt
 * at /transactions/<hash>, a rate alert's market at /lend/markets/<id>. They are read as today's address here, so the
 * old addresses need no redirect rule. Ask AI's messages save no page address: its cards build theirs when drawn.
 */
const MOVED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/transactions(?=[/?#]|$)/, "/activity"],
  [/^\/(?:lend\/markets|hub\/assets)(?=\/[^/?#])/, "/earn/assets"],
  [/^\/(?:lend|hub)(?=[?#]|$)/, "/earn"],
  [/^\/borrow\/markets(?=\/[^/?#])/, "/borrow/collateral"],
  [/^\/dashboard(?=[/?#]|$)/, "/portfolio"],
]

/** Today's address of a stored link, its id, query and hash kept; any other link as it is. */
export function currentHref(href: string): string {
  for (const [old, today] of MOVED) if (old.test(href)) return href.replace(old, today)
  return href
}
