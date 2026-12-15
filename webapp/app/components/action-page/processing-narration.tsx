"use client"

import { useEffect, useMemo, useState } from "react"
import { Check, LoaderCircle } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * The processing stage narrates its (synthetic) work like a reasoning stream — one
 * readable line at a time — instead of a bare spinner. Lines are per-action and flow
 * through `t()`, so they translate with the header language switcher.
 *
 * Cadence is tuned so a 5-line script fully reveals within PROCESSING_SIMULATED_MS
 * (see action-submit-runtime.ts); the last line keeps spinning until the flow advances
 * to `success` and this component unmounts.
 */
const LINE_MS = 360
const WALLET_LINE = "Confirm in your wallet"
const CHAIN_LINE = "Confirming on-chain"

const SCRIPTS: Record<string, string[]> = {
  // SW (5 Dec): no venue in the first line; a pool may be Aerodrome, Balancer or Uniswap v2, never always "Uniswap v3".
  borrow: [
    "Preparing your transaction",
    "Verifying your collateral position",
    "Locking collateral on Aave v4",
    "Opening your credit line",
    "Releasing funds to your wallet",
  ],
  deposit: [
    "Connecting to Aave v4",
    "Routing your deposit to the market",
    "Confirming the supply rate",
    "Minting your yield position",
    "Starting to accrue interest",
  ],
  withdraw: [
    "Connecting to Aave v4",
    "Checking available liquidity",
    "Unwinding your supplied position",
    "Releasing funds to your wallet",
    "Updating your balances",
  ],
  repay: [
    "Connecting to Aave v4",
    "Reading your outstanding debt",
    "Preparing your repayment",
    "Settling your balance",
    "Freeing up your borrowing power",
  ],
  remove: [
    "Checking your health factor headroom",
    "Unlocking your collateral",
    "Withdrawing from Aave v4",
    "Returning funds to your wallet",
    "Updating your borrowing power",
  ],
  claim: [
    "Tallying your rewards",
    "Verifying eligibility",
    "Signing your claim",
    "Sending rewards to your wallet",
    "Updating your balances",
  ],
  swap: [
    "Connecting to the swap router",
    "Refreshing your quote",
    "Submitting your swap",
    "Confirming the transaction",
    "Updating your wallet balances",
  ],
  pledge: [
    "Preparing your transaction",
    "Verifying your LP position",
    "Pledging collateral on Aave v4",
    "Boosting your borrowing power",
    "Finalizing your position",
  ],
  // A points redemption buys a fee discount: no market to connect to, nothing sent to the wallet.
  redeem: [
    "Tallying your rewards",
    "Verifying eligibility",
    "Preparing your transaction",
    "Confirming on-chain",
    "Updating your balances",
  ],
  generic: [
    "Connecting to Aave v4",
    "Preparing your transaction",
    "Confirming on-chain",
    "Finalizing your position",
    "Updating your balances",
  ],
}

/**
 * Pick the narration script for an action from its verb. Order matters: "supply" (pledge
 * collateral) must not fall into the lend-deposit branch. Covers all descriptor verbs —
 * Borrow, Repay, Supply, Remove, Claim, Deposit, Withdraw, Swap — with a generic fallback.
 */
export function processingNarrationScript(verb: string): string[] {
  const v = (verb || "").trim().toLowerCase()
  if (v.includes("borrow")) return SCRIPTS.borrow
  if (v.includes("repay")) return SCRIPTS.repay
  if (v.includes("withdraw")) return SCRIPTS.withdraw
  if (v.includes("remove")) return SCRIPTS.remove
  if (v.includes("supply") || v.includes("pledge") || v.includes("collateral")) return SCRIPTS.pledge
  if (v.includes("deposit") || v.includes("lend")) return SCRIPTS.deposit
  if (v.includes("claim")) return SCRIPTS.claim
  if (v.includes("redeem")) return SCRIPTS.redeem
  if (v.includes("swap")) return SCRIPTS.swap
  return SCRIPTS.generic
}

function usePrefersReducedMotion() {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    setReduce(query.matches)
    const onChange = () => setReduce(query.matches)
    query.addEventListener?.("change", onChange)
    return () => query.removeEventListener?.("change", onChange)
  }, [])
  return reduce
}

/**
 * `waiting`: the wallet has not signed yet (or the chain has not taken the transaction): the first line stays the
 * current one, so no step reads done before the wallet signs (B5, 8 Dec 2026).
 */
export function ProcessingNarration({ verb, waiting = false }: { verb: string; waiting?: boolean }) {
  const { t } = useTranslation()
  // The wallet's own step comes first and stays current until it signs: "Connecting to Aave v4" showed while the
  // wallet was still open, and after it confirmed the card looked stuck (B1m / B1o, 15 Dec Sepolia run). The action's
  // last line is the chain's confirmation, spinning until the receipt.
  const lines = useMemo(() => [WALLET_LINE, ...processingNarrationScript(verb).slice(1, -1), CHAIN_LINE], [verb])
  const reduceMotion = usePrefersReducedMotion()
  const [shown, setShown] = useState(1)

  useEffect(() => {
    if (waiting) {
      setShown(1)
      return
    }
    if (reduceMotion) {
      setShown(lines.length)
      return
    }
    setShown(1)
    let revealed = 1
    const id = window.setInterval(() => {
      revealed += 1
      setShown((prev) => Math.min(lines.length, prev + 1))
      if (revealed >= lines.length) window.clearInterval(id)
    }, LINE_MS)
    return () => window.clearInterval(id)
  }, [lines, reduceMotion, waiting])

  return (
    <ol data-testid="processing-narration" aria-live="polite" className="space-y-3 border-t border-border pt-4">
      {lines.slice(0, shown).map((line, index) => {
        const isDone = index < shown - 1
        return (
          <li
            key={line}
            className={cn(
              "flex items-center gap-2.5 text-[14px] animate-in fade-in slide-in-from-bottom-1 duration-300 motion-reduce:animate-none",
              isDone ? "text-muted-foreground" : "font-medium text-foreground",
            )}
          >
            {isDone ? (
              <Check className="size-4 shrink-0 text-brand" aria-hidden />
            ) : (
              <LoaderCircle
                className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none"
                aria-hidden
              />
            )}
            <span>{t(line)}</span>
          </li>
        )
      })}
    </ol>
  )
}
