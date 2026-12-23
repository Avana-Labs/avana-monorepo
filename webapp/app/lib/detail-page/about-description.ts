/**
 * A detail page's About text, one template per market type, filled from the page's own config (names, chain, venue),
 * so every network reads the same: what the market is, how it earns or what you borrow, the key risk and what Avana
 * does. About four lines in the page's column. Each template is a translation key (all 13 locales).
 */

export type AboutTemplate =
  | { kind: "lend"; name: string; symbol: string; chain: string }
  | { kind: "lendOffChain"; name: string; symbol: string; chain: string }
  | { kind: "asset"; name: string; symbol: string; chain: string }
  | { kind: "pool" | "poolFullRange"; pair: string; venue: string; chain: string }
  | { kind: "loop"; pair: string; venue: string; debt: string }

export const ABOUT_TEMPLATES = {
  lend: "{name} ({symbol}) is deposited in Avana's Hub on {chain}. Depositors earn the interest borrowers pay, at a rate that rises as more of the deposits are borrowed, net of the reserve factor. The main risk is liquidity: withdrawals depend on the Hub's unborrowed {symbol}, so a fully borrowed market can delay them until loans are repaid. Avana prices {symbol} with Aave V4's oracle and keeps every loan within its collateral limits through liquidations.",
  // A Sandbox token no mainnet feed is recorded for: its Oracle section reads "Avana · Not on chain" (R1#13, 23 Dec 2026).
  lendOffChain: "{name} ({symbol}) is deposited in Avana's Hub on {chain}. Depositors earn the interest borrowers pay, at a rate that rises as more of the deposits are borrowed, net of the reserve factor. The main risk is liquidity: withdrawals depend on the Hub's unborrowed {symbol}, so a fully borrowed market can delay them until loans are repaid. Avana prices {symbol} from its market price, which is not kept on chain, and keeps every loan within its collateral limits through liquidations.",
  asset:
    "{name} ({symbol}) is a Hub asset you borrow on Avana on {chain}, against LP positions from approved pools. The borrow rate follows the asset's utilization plus each collateral's risk premium, and you can repay at any time. The key risk is liquidation: if your collateral's value falls below its market's liquidation threshold, part of it is sold to repay the debt. Avana values the collateral with its LP oracle and the debt with Aave V4's oracle, so trading in a pool alone cannot liquidate you.",
  pool: "{pair} liquidity on {venue} can be pledged as collateral on Avana on {chain}. You borrow Hub assets against it up to the market's max LTV, while the position keeps earning its share of the pool's swap fees. The key risks are liquidation, if the position's value falls below the liquidation threshold, and the price range: a position outside its range holds a single token and stops earning fees. Avana's LP oracle values the position at a fair price from both token feeds, kept within the market's band.",
  // A full-range pool (Uniswap v2, Aerodrome Basic) has no price range to leave.
  poolFullRange:
    "{pair} liquidity on {venue} can be pledged as collateral on Avana on {chain}. You borrow Hub assets against it up to the market's max LTV, while the position keeps earning its share of the pool's swap fees. The position covers every price, so it always earns fees; the key risk is liquidation, if the position's value falls below the liquidation threshold. Avana's LP oracle values the position at a fair price from both token feeds, kept within the market's band.",
  loop: "This Loop market borrows {debt} against {pair} liquidity on {venue} and adds it to the same position in one transaction, repeating up to the market's maximum leverage. It earns the pool's swap fees on the larger position, minus the borrow rate on {debt}. The key risks are liquidation as the position's value nears its debt, and the price range, outside which the position stops earning fees. Avana's LP oracle prices the position from both token feeds, and you can unwind it at any time.",
} as const

/** A pool market's template: full-range venues (Uniswap v2, Aerodrome Basic) leave out the price-range risk. */
export function poolAboutKind(venue: string): "pool" | "poolFullRange" {
  return /^(uniswap v2|aerodrome basic)\b/i.test(venue.trim()) ? "poolFullRange" : "pool"
}

/** The template's text in the page's language, its placeholders filled. */
export function aboutTemplateText(template: AboutTemplate, t: (key: string) => string): string {
  const text = t(ABOUT_TEMPLATES[template.kind])
  const values: Record<string, string> =
    template.kind === "lend" || template.kind === "lendOffChain" || template.kind === "asset"
      ? { name: template.name, symbol: template.symbol, chain: template.chain }
      : template.kind === "loop"
        ? { pair: template.pair, venue: template.venue, debt: template.debt }
        : { pair: template.pair, venue: template.venue, chain: template.chain }
  return text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match)
}
