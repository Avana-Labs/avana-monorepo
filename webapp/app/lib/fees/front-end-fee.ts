import {
  DEFAULT_FEE_RULES,
  FEE_ACTIONS,
  LP_VALUE_ACTIONS,
  quoteFee,
  roundBps,
  type FeeAction,
  type FeeRules,
} from "@/convex/lib/fees"

/**
 * The Avana front-end fee (Q-409): 10 bps by default of every value-moving action the app builds (the
 * list is `FEE_ACTIONS`: lending, borrowing, swaps, Loop's loop, reduce leverage and close, Umbrella's
 * stake, unstake and reward claims, LP fee claims), from the rules in Convex `frontendFee.getConfig`.
 * The amount always comes from `quoteFee` in services/convex/convex/lib/fees.ts, the one function
 * that also sizes the fee transfer the app adds to the action's batch, so the fee shown is the fee
 * sent. No fee: actions that move no tokens (Umbrella's cooldown, a points redemption), the faucet's
 * setup steps and keeper liquidations.
 */

export type { FeeAction, FeeRules } from "@/convex/lib/fees"

let baseRules: FeeRules = DEFAULT_FEE_RULES
let memberDiscountBps = 0
let currentRules: FeeRules = DEFAULT_FEE_RULES
const listeners = new Set<() => void>()

/**
 * The fee rules in force: Convex `frontendFee.getConfig` once it has loaded, the defaults before, less the signed-in
 * wallet's membership discount (`setFrontendMemberDiscount`), so the fee row and the fee transfer both start from it.
 */
export function frontendFeeRules(): FeeRules {
  return currentRules
}

function applyRules() {
  const next = memberDiscountBps > 0 ? { ...baseRules, memberDiscountBps } : baseRules
  if (next === currentRules) return
  currentRules = next
  for (const listener of listeners) listener()
}

export function setFrontendFeeRules(rules: FeeRules) {
  if (rules === baseRules) return
  baseRules = rules
  applyRules()
}

/**
 * The bps off every rate for the wallet's membership, computed by Convex; 0 for a guest or a wallet with no membership.
 * A discount counts in tenths of a bps: 100 AVA take 0.2 bps off (S7-73).
 */
export function setFrontendMemberDiscount(bps: number) {
  const next = Number.isFinite(bps) && bps > 0 ? roundBps(bps) : 0
  if (next === memberDiscountBps) return
  memberDiscountBps = next
  applyRules()
}

export function subscribeFrontendFeeRules(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function isFeeAction(action: string): action is FeeAction {
  return (FEE_ACTIONS as readonly string[]).includes(action)
}

/** The rate of an action in bps; 0 for anything that is not a Q-409 action (a cooldown or a points redemption, for example). */
export function frontendFeeBps(action: string, rules: FeeRules = currentRules): number {
  if (!isFeeAction(action)) return 0
  const quote = quoteFee(rules, {
    action,
    basis: LP_VALUE_ACTIONS.has(action)
      ? { kind: "lpValue", valueUsd8: 0n, decimals: 6, priceUsd8: 100_000_000n }
      : { kind: "amount", amount: 0n, decimals: 6, priceUsd8: 100_000_000n },
    gas: NO_GAS,
  })
  return quote.feeBps
}

const NO_GAS = { gasUnits: 0n, baseFeeWei: 0n, priorityFeeWei: 0n, l1FeeWei: 0n, nativeUsd8: 0n } as const

/**
 * The fee in USD on an action's USD amount, for the "Avana Platform Fee" row while an action's
 * token amounts are not wired yet: the amount as 6-decimal USD at a price of 1, through the same
 * `quoteFee` (rounded down). 0 for anything that is not a Q-409 action.
 */
export function frontendFeeUsd(action: string, amountUsd: number, rules: FeeRules = currentRules): number {
  if (!isFeeAction(action) || !Number.isFinite(amountUsd) || amountUsd <= 0) return 0
  const units = BigInt(Math.floor(amountUsd * 1e6))
  const quote = quoteFee(rules, {
    action,
    basis: LP_VALUE_ACTIONS.has(action)
      ? { kind: "lpValue", valueUsd8: units * 100n, decimals: 6, priceUsd8: 100_000_000n }
      : { kind: "amount", amount: units, decimals: 6, priceUsd8: 100_000_000n },
    gas: NO_GAS,
  })
  return Number(quote.feeAmount) / 1e6
}

/**
 * The fee in token units on an action's token amount, through `quoteFee` (rounded down). With no
 * price the USD cap does not apply. 0 for anything that is not a Q-409 action.
 */
export function frontendFeeAmount(
  action: string,
  amount: bigint,
  decimals: number,
  rules: FeeRules = currentRules,
  priceUsd8 = 0n,
): bigint {
  if (!isFeeAction(action) || LP_VALUE_ACTIONS.has(action) || amount <= 0n) return 0n
  return quoteFee(rules, { action, basis: { kind: "amount", amount, decimals, priceUsd8 }, gas: NO_GAS }).feeAmount
}

/**
 * The most that can be sent when the fee comes on top of it and both must fit in `total` (a stake, a deposit):
 * `⌊total / (1 + rate)⌋`, for a rate that may carry a tenth of a bps.
 */
export function amountBeforeFee(total: bigint, bps: number): bigint {
  if (total <= 0n) return 0n
  const tenths = Number.isFinite(bps) && bps > 0 ? BigInt(Math.round(bps * 10)) : 0n
  return (total * 100_000n) / (100_000n + tenths)
}

/**
 * The stablecoins a Sandbox pledge's or Remove's fee is paid in, in order: the first the wallet holds enough of. The
 * fee is on the LP's value, and the LP itself is not split, so it leaves the wallet in one of these (as on chain,
 * `lpValueFee`). The Sandbox ledger charges it by this list (`recordTransaction`) and the review names the same token.
 */
export const LP_VALUE_FEE_ASSETS = ["usdc", "gho", "usdt", "dai"] as const

/**
 * The token a Sandbox LP-value fee of `feeUsd` leaves the wallet in, from what the wallet holds (by `assetId`, else
 * `symbol`): the first of `LP_VALUE_FEE_ASSETS` it holds enough of, a stablecoin at $1. Null when it holds none: the
 * ledger then takes no fee, and the review states the fee in dollars only.
 */
export function lpValueFeeToken(
  holdings: ReadonlyArray<{ assetId?: string; symbol?: string; amount: number }> | null | undefined,
  feeUsd: number,
): { symbol: string; amount: number; usd: number } | null {
  if (!holdings || !(feeUsd > 0)) return null
  for (const asset of LP_VALUE_FEE_ASSETS) {
    const held = holdings
      .filter((row) => (row.assetId ?? row.symbol ?? "").toLowerCase() === asset)
      .reduce((sum, row) => sum + (Number.isFinite(row.amount) ? row.amount : 0), 0)
    if (held >= feeUsd) return { symbol: asset.toUpperCase(), amount: feeUsd, usd: feeUsd }
  }
  return null
}

/** Languages whose fee sentence writes the decimal with a comma ("0,10 %"). */
const COMMA_DECIMAL_LANGUAGES = new Set(["DE", "FR", "ID", "NL", "PT", "RU", "TR"])

/** Fills `{bps}` and `{pct}` of the fee sentence: 10 and 0.10 (or 0,10); a rate with a tenth reads 9.8 and 0.098. */
export function fillFeeRate(text: string, bps: number, language = "EN"): string {
  const rate = roundBps(bps)
  const comma = COMMA_DECIMAL_LANGUAGES.has(language.toUpperCase())
  const local = (figure: string) => (comma ? figure.replace(".", ",") : figure)
  return text
    .replace("{bps}", local(String(rate)))
    .replace("{pct}", local((rate / 100).toFixed(Number.isInteger(rate) ? 2 : 3)))
}

/** The Q-409 action of an action page kind; claim collects LP fees (`claimFees`). */
export function feeActionForKind(kind: string): FeeAction | null {
  switch (kind) {
    case "claim":
      return "claimFees"
    case "borrow":
      return "borrow"
    case "repay":
      return "repay"
    case "supply":
    case "pledge":
      return "pledge"
    case "remove":
      return "withdrawCollateral"
    case "deposit":
      return "supply"
    case "withdraw":
      return "withdraw"
    default:
      return null
  }
}

/** The rate the fee tooltip states: the default rate less the member discount, 0 when the fee is off. */
export function statedFeeBps(rules: FeeRules = currentRules): number {
  return rules.enabled ? Math.max(0, roundBps(rules.defaultBps - (rules.memberDiscountBps ?? 0))) : 0
}
