"use client"

import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import type { ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { isSendCancelled, isStillPending } from "@/app/lib/routers/send-messages"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"

/** A rejection in the wallet, or a cancel sent from it: both read as cancelled, never as an error. */
export function isWalletCancel(error: unknown): boolean {
  if (isUserRejection(error) || isSendCancelled(error)) return true
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return /you rejected the transaction|user rejected|user denied|rejected the request/i.test(message)
}

export type ActionOutcome = { tone: "error" | "success"; title: string; message: string }

export type ActionNetworkGuard = {
  isWrongNetwork: boolean
  blockedReason?: string | null
  switchToTarget?: () => Promise<boolean>
}

/** `submit(run)` ignores a second call while one is in flight (a double click), clears the banner, and marks the page pending while `run` signs and sends. */
export function useActionSubmit<Stage extends string>({
  setStage,
  fallbackMessage,
}: {
  setStage: Dispatch<SetStateAction<Stage>>
  fallbackMessage: string
}) {
  const { t } = useTranslation()
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null)
  const [isPending, setIsPending] = useState(false)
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
          reportActionFailure(actionErrorMessage(error, fallback), { pending: isStillPending(error) })
        }
        setStage("review" as Stage)
      } finally {
        pendingRef.current = false
        setIsPending(false)
      }
    },
    [fallbackMessage, setStage, t],
  )

  const blockWrongNetwork = useCallback(async (guard: ActionNetworkGuard): Promise<boolean> => {
    if (!guard.isWrongNetwork) return false
    if (guard.switchToTarget && (await guard.switchToTarget())) return false
    reportWalletCancelled(true)
    return true
  }, [])

  return { successUi, setSuccessUi, outcome, setOutcome, isPending, submit, blockWrongNetwork }
}
