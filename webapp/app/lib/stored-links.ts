import { readableMarketHref } from "@/app/lib/market-address/book"
import { actionOfWord } from "@/app/lib/action-system/contracts"
import { readableOldActionHref } from "@/app/lib/action-system/action-links"

/** Links already saved in the database keep the address their page had when they were written: a notification's receipt at /transactions/<hash>, a rate alert's market at /lend/markets/<id>. */
const MOVED: ReadonlyArray<readonly [RegExp, string]> = [
  // The whole list is the Portfolio's Activity tab; a receipt keeps its own page.
  [/^\/(?:transactions|activity)\/?(?=#|$)/, "/portfolio?tab=activity"],
  [/^\/transactions(?=\/[^/?#])/, "/activity"],
  [/^\/(?:lend\/markets|hub\/assets)(?=\/[^/?#])/, "/earn/assets"],
  [/^\/(?:lend|hub)(?=[?#]|$)/, "/earn"],
  [/^\/borrow\/markets(?=\/[^/?#])/, "/borrow/collateral"],
  [/^\/dashboard(?=[/?#]|$)/, "/portfolio"],
  [/^\/swap(?=[/?#]|$)/, "/actions/swap"],
  // `/loop/markets/<id>` is read by readableMarketHref as it is.
  [/^\/loop(?=[/?#]|$)(?!\/markets\/)/, "/leverage"],
]

/** Today's address of a stored link, its id, query and hash kept (a market's and an action's at their readable addresses); any other link as it is. */
export function currentHref(href: string): string {
  for (const [old, today] of MOVED) if (old.test(href)) return readableMarketHref(href.replace(old, today))
  const action = /^\/actions\/([^/?#]+)\/?(\?[^#]*)?$/.exec(href)
  const ref = action ? actionOfWord(action[1]!) : null
  if (ref) return readableOldActionHref(ref.product, ref.kind, new URLSearchParams(action![2] ?? ""))
  return readableMarketHref(href)
}
