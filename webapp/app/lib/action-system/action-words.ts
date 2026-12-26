import type { ActionKind, ActionProduct, ActionRef } from "./contracts"

/**
 * An action's readable address: its product's page, the pool, the action, and an ordinal only when the wallet holds
 * more than one position on that pool. The network is the app's network switch, never the address.
 *   /borrow/gho-usdc/repay   /loop/usdc-weth/close/2   /earn/usdc/deposit   /borrow/pledge   /rewards/redeem
 * No imports beyond types, so the link guards (safe-links.ts) can read an address too.
 */

/** The page an action's address sits under. */
export const ACTION_PAGE: Readonly<Record<ActionProduct, string>> = { borrow: "borrow", lend: "earn", loop: "loop", rewards: "rewards" }

/** Each page's action words, the last part of an address (also next.config.mjs, which serves them). */
export const ACTION_WORDS: Readonly<Record<ActionProduct, Readonly<Record<string, ActionKind>>>> = {
  borrow: { pledge: "supply", borrow: "borrow", repay: "repay", remove: "remove", collect: "claim" },
  lend: { deposit: "deposit", withdraw: "withdraw" },
  loop: { open: "loop", increase: "loop", deleverage: "deleverage", close: "close" },
  rewards: { redeem: "claim" },
}

const PRODUCT_OF_PAGE: Readonly<Record<string, ActionProduct>> = { borrow: "borrow", earn: "lend", loop: "loop", rewards: "rewards" }

export type ActionAddress = ActionRef & { page: string; word: string; slug: string | null; ordinal: number | null }

/** The action a page's word opens (`/actions/<word>?…` as next.config.mjs serves a readable address), or null. */
export function actionOfPageWord(page: string, word: string): ActionRef | null {
  const product = Object.hasOwn(PRODUCT_OF_PAGE, page) ? PRODUCT_OF_PAGE[page]! : null
  const words = product ? ACTION_WORDS[product] : null
  return product && words && Object.hasOwn(words, word) ? { product, kind: words[word]! } : null
}

const SLUG = /^[a-z0-9][a-z0-9.-]*$/
const ORDINAL = /^[1-9]\d*$/

/** The action at a readable address (its path; a query or hash after it is ignored), or null for any other page. */
export function readActionAddress(href: string | null | undefined): ActionAddress | null {
  const match = /^\/(borrow|earn|loop|rewards)((?:\/[^/?#]+){1,3})\/?(?:[?#]|$)/.exec(href ?? "")
  if (!match) return null
  const page = match[1]!
  const parts = match[2]!.slice(1).split("/")
  const [first, second, third] = parts
  if (parts.length === 1) {
    const action = actionOfPageWord(page, first!)
    return action && { ...action, page, word: first!, slug: null, ordinal: null }
  }
  const action = actionOfPageWord(page, second!)
  if (!action || action.product === "rewards" || !SLUG.test(first!)) return null
  if (third !== undefined && (!ORDINAL.test(third) || Number(third) < 2)) return null
  return { ...action, page, word: second!, slug: first!, ordinal: third === undefined ? null : Number(third) }
}
