"use client"

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react"
import { ExternalLink, LoaderCircle } from "@/app/components/icons"
import { shortReceiptHash } from "@/app/components/action-page/transaction-receipt"
import { chainExplorerBase, explorerTxUrl } from "@/app/lib/activity/explorer"
import {
  type ChainProgress,
  chainProgress,
  resetChainProgress,
  subscribeChainProgress,
  subscribeWalletStepProgress,
  walletStepProgress,
} from "@/app/lib/routers/wallet-steps"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { DrawnCheck } from "@/app/components/motion/drawn-check"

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
 * `waiting`: an on-chain action whose wallet and chain steps are real. The lines follow them as they happen (B1m,
 * 15 Dec Sepolia run: timed lines said "Connecting to Aave v4" after the wallet had signed, and the card looked
 * frozen): Confirm in your wallet → Sent, with the hash and a live seconds count → Confirmed in block N → Updating
 * your balances. Without `waiting` (the Sandbox, no wallet) the action's own lines play on a timer.
 */
export function ProcessingNarration({ verb, waiting = false }: { verb: string; waiting?: boolean }) {
  return waiting ? <LiveChainNarration /> : <TimedNarration verb={verb} />
}

function useChainProgress(): ChainProgress {
  return useSyncExternalStore(subscribeChainProgress, chainProgress, chainProgress)
}

function useWalletSigned(): boolean {
  const log = useSyncExternalStore(subscribeWalletStepProgress, walletStepProgress, walletStepProgress)
  return log.some((event) => event.kind === "transaction" && event.phase === "done")
}

/** Whether the wallet has answered for the action in flight: its button then stops asking for the wallet. */
export function useActionSigned(): boolean {
  const signed = useWalletSigned()
  return Boolean(useChainProgress().sentAt) || signed
}

function useSecondsSince(since: number | undefined, running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!since || !running) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [since, running])
  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0
}

function NarrationLine({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li
      className={cn(
        "flex items-center gap-2.5 text-[14px] animate-in fade-in slide-in-from-bottom-1 duration-300 motion-reduce:animate-none",
        done ? "text-muted-foreground" : "font-medium text-foreground",
      )}
    >
      {done ? (
        // The step's spinner gives way to a tick that draws itself on.
        <span className="check-pop inline-flex" data-checked="true">
          <DrawnCheck drawn drawIn className="size-4 shrink-0 text-brand" />
        </span>
      ) : (
        <LoaderCircle className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none" aria-hidden />
      )}
      {children}
    </li>
  )
}

function LiveChainNarration() {
  const { t } = useTranslation()
  // The card opens before the wallet does: whatever a previous action left is cleared here.
  useLayoutEffect(() => resetChainProgress(), [])
  const progress = useChainProgress()
  const signed = useWalletSigned() || Boolean(progress.sentAt)
  const mined = progress.block != null
  const seconds = useSecondsSince(progress.sentAt, signed && !mined)
  const explorerBase = progress.hash && progress.chainId ? chainExplorerBase(progress.chainId, undefined) : null
  const href = explorerBase && progress.hash ? explorerTxUrl(explorerBase, progress.hash) : null

  return (
    <ol data-testid="processing-narration" aria-live="polite" className="space-y-3 border-t border-border pt-4">
      <NarrationLine done={signed}>
        <span>{t(signed ? "Signed in your wallet" : WALLET_LINE)}</span>
      </NarrationLine>
      {signed ? (
        <NarrationLine done={mined}>
          <span>{t(mined ? "Sent to the network" : "Waiting for a block")}</span>
          {!mined ? <span className="font-data text-[12px] text-muted-foreground">{seconds}s</span> : null}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-[12px] font-normal text-muted-foreground hover:text-foreground"
            >
              {shortReceiptHash(progress.hash!)}
              <ExternalLink className="size-3" />
            </a>
          ) : null}
        </NarrationLine>
      ) : null}
      {mined ? (
        <>
          <NarrationLine done>
            <span>{t("Confirmed in block {block}").replace("{block}", String(progress.block))}</span>
          </NarrationLine>
          <NarrationLine done={false}>
            <span>{t("Updating your balances")}</span>
          </NarrationLine>
        </>
      ) : null}
    </ol>
  )
}

function TimedNarration({ verb }: { verb: string }) {
  const { t } = useTranslation()
  // One chain line at the end, even when the verb's script already names it (Loop did: a duplicate React key).
  const lines = useMemo(() => [...processingNarrationScript(verb).slice(0, -1).filter((line) => line !== CHAIN_LINE), CHAIN_LINE], [verb])
  const reduceMotion = usePrefersReducedMotion()
  const [shown, setShown] = useState(1)

  useEffect(() => {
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
  }, [lines, reduceMotion])

  return (
    <ol data-testid="processing-narration" aria-live="polite" className="space-y-3 border-t border-border pt-4">
      {lines.slice(0, shown).map((line, index) => (
        <NarrationLine key={line} done={index < shown - 1}>
          <span>{t(line)}</span>
        </NarrationLine>
      ))}
    </ol>
  )
}
