/**
 * The Loop page of a Sandbox Multiply market. The app lists every Multiply market as a Loop market whose id is
 * `<multiply id>--<debt symbol>` (app/lib/sandbox-mode/loop-markets.ts, `loopMarketSlug`), and opens it at
 * /loop/markets/<that id>; the old /multiply pages are gone.
 */
export function sandboxLoopMarketHref(multiplyId: string, debtSymbol: string): string {
  return `/loop/markets/${multiplyId.toLowerCase()}--${debtSymbol.toLowerCase()}`
}
