import type { LoopMarket } from "./types"

type Translate = (key: string) => string
const english: Translate = (key) => key

/**
 * Static Loop copy kept in the web app, through `t()` with `{pair}` and `{debt}` filled from the market. The server
 * page calls these without a translator for the English SEO text.
 */
export function fillLoopCopy(text: string, market: Pick<LoopMarket, "pairLabel" | "debt">) {
  return text.replaceAll("{pair}", market.pairLabel).replaceAll("{debt}", market.debt.symbol)
}

export function loopAboutDescription(market: Pick<LoopMarket, "pairLabel" | "debt">, t: Translate = english) {
  return fillLoopCopy(
    t(
      "Loop {pair} levers a pledged Uniswap v4 position on this pool: each step borrows {debt}, swaps part of it into the pool's other token and adds both to the same NFT, in one transaction.",
    ),
    market,
  )
}

export function loopFaqs(market: Pick<LoopMarket, "pairLabel" | "debt">, t: Translate = english) {
  return [
    {
      question: t("What does a loop do?"),
      answer: t(
        "It borrows {debt} against your pledged {pair} position, swaps part of the loan into the other pool token and adds both back to the same NFT, up to eight times in one transaction. If any step misses its quote, the whole transaction reverts.",
      ),
    },
    {
      question: t("What do I earn and what do I pay?"),
      answer: t(
        "You earn the pool's swap fees on the larger position and pay borrow interest on the {debt} debt. Donations to the pool are one-off and never part of the APY. The loop's own swaps pay the pool fee once, as an execution cost.",
      ),
    },
    {
      question: t("How do I reduce or exit a loop?"),
      answer: t(
        "Deleverage removes part of the NFT's liquidity, swaps it to {debt} and repays debt in one transaction. Close repays all of the debt and returns the NFT with its remaining liquidity to your wallet.",
      ),
    },
    {
      question: t("What are the risks?"),
      answer: t(
        "Leverage tightens the buffer above liquidation, and a position outside its range earns no swap fees while its debt keeps accruing interest. Only use leverage you can maintain through market moves.",
      ),
    },
  ].map((faq) => ({ question: faq.question, answer: fillLoopCopy(faq.answer, market) }))
}
