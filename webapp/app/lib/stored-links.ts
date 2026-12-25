import { readableMarketHref } from "@/app/lib/market-address/book"

/** Links already saved in the database keep the address their page had when they were written: a notification's receipt at /transactions/<hash>, a rate alert's market at /lend/markets/<id>. */
const MOVED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/transactions(?=[/?#]|$)/, "/activity"],
  [/^\/(?:lend\/markets|hub\/assets)(?=\/[^/?#])/, "/earn/assets"],
  [/^\/(?:lend|hub)(?=[?#]|$)/, "/earn"],
  [/^\/borrow\/markets(?=\/[^/?#])/, "/borrow/collateral"],
  [/^\/dashboard(?=[/?#]|$)/, "/portfolio"],
  [/^\/swap(?=[/?#]|$)/, "/actions/swap"],
]

/** Today's address of a stored link, its id, query and hash kept (a market's at its readable address); any other link as it is. */
export function currentHref(href: string): string {
  for (const [old, today] of MOVED) if (old.test(href)) return readableMarketHref(href.replace(old, today))
  return readableMarketHref(href)
}
