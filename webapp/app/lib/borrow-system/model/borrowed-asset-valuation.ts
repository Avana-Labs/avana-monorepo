import { TOKEN_SCALE, mulDiv } from "./units"

/** Borrowed-asset (debt) valuation — the §7 model, kept strictly separate from LP-collateral valuation. Debt is NEVER valued with an LP price. */

export function borrowedAssetUsd6(tokenAmountWad: bigint, priceUsd6: bigint): bigint {
  if (tokenAmountWad <= 0n || priceUsd6 <= 0n) return 0n
  return mulDiv(tokenAmountWad, priceUsd6, TOKEN_SCALE)
}

/** Reprice a USD6 debt figure (principal + accrued interest, fixed at borrow-time price) to the current token price. */
export function repriceDebtValueUsd6(
  debtValueUsd6AtBorrow: bigint,
  priceAtBorrowUsd6: bigint | undefined,
  currentPriceUsd6: bigint | undefined,
): bigint {
  if (!priceAtBorrowUsd6 || priceAtBorrowUsd6 <= 0n || !currentPriceUsd6 || currentPriceUsd6 <= 0n) {
    return debtValueUsd6AtBorrow
  }
  return mulDiv(debtValueUsd6AtBorrow, currentPriceUsd6, priceAtBorrowUsd6)
}
