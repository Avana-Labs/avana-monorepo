import { actionPagePath } from "@/app/lib/action-system/contracts"
import { swapHref } from "@/app/lib/action-system/swap-address"
import { knownMarketHref } from "@/app/lib/market-address/book"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"

/** Where an action opened from a holdings card closes back to. */
export const ASK_AI_RETURN_HREF = "/ask"

/** The Portfolio's Wallet tab, where every LP the card leaves out is listed. */
export const PORTFOLIO_WALLET_HREF = "/portfolio?tab=wallet"

export type AskAIHoldingMenuItem = {
  /** The English label, translated where it is drawn. */
  label: string
  /** Shown after the translated label ("Swap GHO"). */
  suffix?: string
  icon: string
  href: string
  group?: "navigate" | "action"
}

/** A holding's button and its ⋯ menu, the ones the Portfolio's row for that holding shows. */
export type AskAIHoldingButton = {
  /** The English label, translated where it is drawn. */
  label: string
  href: string
  menu?: AskAIHoldingMenuItem[]
  /** The ⋯ menu's name: "Manage {name}" with this pair, else "More actions". */
  menuName?: string
  product?: "earn" | "borrow" | "loop"
}

export type AskAIHoldingLinks = { href?: string; button?: AskAIHoldingButton }

const withReturn = (params: Record<string, string>) => ({ ...params, return: ASK_AI_RETURN_HREF })

/** Swap out of a token the swap lists, as the Portfolio's Swap; null for one it cannot swap. */
export function swapFromAsk(symbol: string): string | null {
  const wanted = symbol.toLowerCase()
  const asset = SWAP_ASSETS.find(
    (item) => item.isSwapEnabled && !item.isLpToken && (item.symbol.toLowerCase() === wanted || item.id === wanted),
  )
  return asset ? swapHref({ from: asset.id, return: ASK_AI_RETURN_HREF }) : null
}

export const depositHref = (symbol: string) => actionPagePath("lend", "deposit", withReturn({ market: symbol }))

/** An Earn deposit, as the Earn tab's row: the row withdraws, its button deposits more, the ⋯ withdraws or swaps. */
export function earnLinks(symbol: string): AskAIHoldingLinks {
  const withdraw = actionPagePath("lend", "withdraw", withReturn({ market: symbol }))
  const swap = swapFromAsk(symbol)
  return {
    href: withdraw,
    button: {
      label: "Deposit",
      href: depositHref(symbol),
      product: "earn",
      menu: [
        { label: "Withdraw", icon: "withdraw", href: withdraw },
        ...(swap ? [{ label: "Swap", suffix: symbol, icon: "swap", group: "navigate" as const, href: swap }] : []),
      ],
    },
  }
}

/** A Borrow account's collateral, as the Borrow tab's row: Borrow, and Repay, Pledge more, Remove and Collect fees under ⋯; the row opens its pool. */
export function collateralLinks(marketId: string, pair: string, debt?: { asset: string }): AskAIHoldingLinks {
  const borrow = actionPagePath("borrow", "borrow", withReturn({ market: marketId }))
  return {
    href: knownMarketHref("pool", marketId) ?? borrow,
    button: {
      label: "Borrow",
      href: borrow,
      product: "borrow",
      menuName: pair,
      menu: [
        ...(debt ? [{ label: "Repay", icon: "repay", href: repayHref(marketId, debt.asset) }] : []),
        { label: "Pledge more", icon: "pledge", href: actionPagePath("borrow", "supply", withReturn({ market: marketId })) },
        { label: "Remove", icon: "remove", href: actionPagePath("borrow", "remove", withReturn({ market: marketId })) },
        { label: "Collect fees", icon: "collect", href: actionPagePath("borrow", "claim", withReturn({ market: marketId })) },
      ],
    },
  }
}

/** Repay of one debt: its account and its token, so the form opens on that debt. */
export const repayHref = (marketId: string, asset: string) =>
  actionPagePath("borrow", "repay", withReturn({ market: marketId, asset }))

export function debtLinks(marketId: string, asset: string): AskAIHoldingLinks {
  const repay = repayHref(marketId, asset)
  return { href: repay, button: { label: "Repay", href: repay } }
}

/** A Leverage position, as the Leverage tab's row: Leverage, and Deleverage and Close under ⋯; the row opens its market. */
export function loopLinks(marketId: string, pair: string): AskAIHoldingLinks {
  const loop = actionPagePath("loop", "loop", withReturn({ market: marketId }))
  return {
    href: knownMarketHref("loop", marketId) ?? loop,
    button: {
      label: "Leverage",
      href: loop,
      product: "loop",
      menuName: pair,
      menu: [
        { label: "Deleverage", icon: "deleverage", href: actionPagePath("loop", "deleverage", withReturn({ market: marketId })) },
        { label: "Close", icon: "close", href: actionPagePath("loop", "close", withReturn({ market: marketId })) },
      ],
    },
  }
}

/** An Umbrella share, as the Wallet tab's: it unstakes. */
export function umbrellaLinks(symbol: string): AskAIHoldingLinks {
  const unstake = umbrellaTabPath("unstake", symbol)
  return { href: unstake, button: { label: "Unstake", href: unstake } }
}

/** A wallet token, as the Wallet tab's: its button swaps; the row deposits it where Earn takes it (the card's table decides), else swaps. */
export function walletLinks(symbol: string): AskAIHoldingLinks {
  const swap = swapFromAsk(symbol)
  return swap ? { href: swap, button: { label: "Swap", href: swap } } : {}
}

/** A wallet LP, as the Wallet tab's Pools: the row and its button pledge it. */
export function walletLpLinks(marketId: string): AskAIHoldingLinks {
  const pledge = actionPagePath("borrow", "supply", withReturn({ market: marketId }))
  return { href: pledge, button: { label: "Pledge", href: pledge } }
}
