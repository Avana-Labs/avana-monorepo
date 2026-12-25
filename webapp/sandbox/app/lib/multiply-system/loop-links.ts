import { marketHref } from "@/app/lib/market-address/book"

/**
 * The Loop page of a Sandbox Multiply market. The app lists every Multiply market as a Loop market whose id is
 * `<multiply id>--<debt symbol>` (app/lib/sandbox-mode/loop-markets.ts, `loopMarketSlug`), and opens it at its
 * readable address (app/lib/market-address/book.ts); the old /multiply pages are gone.
 */
export function sandboxLoopMarketHref(multiplyId: string, debtSymbol: string): string {
  return marketHref("loop", `${multiplyId.toLowerCase()}--${debtSymbol.toLowerCase()}`)
}
