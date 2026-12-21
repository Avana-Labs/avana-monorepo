import type { LendTransactionIntent, LendTransactionPreview } from "@/app/lib/lend-system/contracts"

/**
 * What a deposit or withdrawal leaves, from figures already on the page: shown the moment an amount is typed, while
 * the chain preview is read. That took about two seconds with "$0.00" under the amount and no rows (S7-10). It never
 * enables the button: only the chain preview does.
 */
export function estimateLendPreview(
  intent: LendTransactionIntent,
  input: {
    kind: "deposit" | "withdraw"
    amount: number
    supplied: number
    principal: number
    priceUsd: number
    apy: number
    availableLiquidity: number
  },
): LendTransactionPreview {
  const side = (supplied: number, principal: number) => ({
    suppliedAmount: supplied,
    suppliedValueUsd: supplied * input.priceUsd,
    principalAmount: principal,
    interestEarned: Math.max(0, supplied - principal),
    rewardsEarnedUsd: 0,
    totalEarnedUsd: 0,
    currentApy: input.apy,
  })
  const before = side(input.supplied, input.principal)
  const left = Math.max(0, input.supplied - input.amount)
  const after =
    input.kind === "deposit"
      ? side(input.supplied + input.amount, input.principal + input.amount)
      : side(left, input.supplied > 0 ? (input.principal * left) / input.supplied : 0)
  return {
    intent,
    allowed: true,
    warnings: [],
    validationErrors: [],
    before,
    after,
    maxWithdrawable: Math.min(input.supplied, input.availableLiquidity),
  }
}
