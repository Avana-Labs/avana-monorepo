"use client"

import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import type { ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"

/** A cancel in the wallet, thrown as the wallet's error or as an action's "You rejected the transaction." result. */
export function isWalletCancel(error: unknown): boolean {
  if (isUserRejection(error)) return true
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return /you rejected the transaction|user rejected|user denied|rejected the request/i.test(message)
}

/** The banner an action page shows above its footer: a failed submit, or a gate such as a wrong network. */
export type ActionOutcome = { tone: "error" | "success"; title: string; message: string }

/** Where a network gate stands: whether the wallet is on a chain the app cannot use, and why. */
export type ActionNetworkGuard = {
  isWrongNetwork: boolean
  blockedReason?: string | null
  /** Asks the wallet to switch to the app's chain; true once it has. */
  switchToTarget?: () => Promise<boolean>
}

/**
 * The submit state every product's action page shares (Lend, Borrow, Loop): the success screen, the outcome banner,
 * the pending flag and one `submit` that runs a page's own transaction flow.
 *
 * `submit(run)` ignores a second call while one is in flight (a double click), clears the banner, and marks the page
 * pending while `run` signs and sends. If `run` throws, the raw message stays in development logs and the user sees
 * the plain-language copy (`actionErrorMessage`, issue #143) under "Something went wrong" in the review's failure notice,
 * from where the same button retries. `run` sets the success screen and stage itself, as each product
 * builds its own receipt.
 */
export function useActionSubmit<Stage extends string>({
  setStage,
  fallbackMessage,
}: {
  setStage: Dispatch<SetStateAction<Stage>>
  /** Shown when the error carries no message of its own, in English: it is translated here. */
  fallbackMessage: string
}) {
  const { t } = useTranslation()
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null)
  const [isPending, setIsPending] = useState(false)
  // A ref, not the state: two clicks in one frame both read the state before it updates.
  const pendingRef = useRef(false)

  const submit = useCallback(
    async (run: () => Promise<void>) => {
      if (pendingRef.current) return
      pendingRef.current = true
      setOutcome(null)
      reportWalletCancelled(false)
      setIsPending(true)
      try {
        await run()
      } catch (error) {
        // Every failure reads the same: the review again with the amounts kept, and the failure notice under its
        // buttons with the reason (a cancel in the wallet, a revert, or the error).
        if (isWalletCancel(error)) reportWalletCancelled(true)
        else {
          const fallback = t(fallbackMessage)
          if (process.env.NODE_ENV !== "production") console.error(error instanceof Error ? error.message : fallback)
          reportActionFailure(actionErrorMessage(error, fallback))
        }
        setStage("review" as Stage)
      } finally {
        pendingRef.current = false
        setIsPending(false)
      }
    },
    [fallbackMessage, setStage, t],
  )

  /**
   * On another chain the same click first asks the wallet to switch, then the action runs as usual. True (stop) only
   * when the wallet did not switch: a rejected switch reads as a cancel in the wallet, like a rejected transaction.
   */
  const blockWrongNetwork = useCallback(async (guard: ActionNetworkGuard): Promise<boolean> => {
    if (!guard.isWrongNetwork) return false
    if (guard.switchToTarget && (await guard.switchToTarget())) return false
    reportWalletCancelled(true)
    return true
  }, [])

  return { successUi, setSuccessUi, outcome, setOutcome, isPending, submit, blockWrongNetwork }
}
