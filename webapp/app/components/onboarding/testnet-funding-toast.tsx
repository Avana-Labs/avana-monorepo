"use client"

import { useEffect } from "react"
import { Check, LoaderCircle, X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import {
  dismissTestnetFunding,
  resumeTestnetFunding,
  retryTestnetFunding,
  useTestnetFunding,
} from "@/app/lib/onboarding/testnet-funding"

/** How long the "funds are in your wallet" and "no faucet" notes stay before they close themselves. */
export const FUNDING_NOTE_MS = 8_000

/**
 * The background grant of "Enter the testnet", in the site chrome so it outlives the onboarding page: sending, landed,
 * failed with Retry, or no faucet on this network. A reload picks up a grant this browser left running or failed.
 */
export function TestnetFundingToast() {
  const { t } = useTranslation()
  const funding = useTestnetFunding()
  const mode = useNetworkMode()
  const wallet = useSiweToken()?.wallet

  useEffect(() => {
    if (wallet && mode !== "sandbox") resumeTestnetFunding(wallet)
  }, [mode, wallet])

  useEffect(() => {
    if (funding.status !== "funded" && funding.status !== "unavailable") return
    const timer = window.setTimeout(dismissTestnetFunding, FUNDING_NOTE_MS)
    return () => window.clearTimeout(timer)
  }, [funding.status])

  if (funding.status === "idle" || mode === "sandbox") return null
  const message =
    funding.status === "funding"
      ? t("Sending test funds to your wallet…")
      : funding.status === "funded"
        ? t("Your test funds are in your wallet.")
        : funding.status === "failed"
          ? t("Test funds could not be sent.")
          : t("This network has no faucet yet.")

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="testnet-funding-toast"
      data-state={funding.status}
      // Under the header, never over a card's buttons, which sit at the bottom of the card and the screen.
      className="fixed inset-x-4 top-20 z-[60] rounded-radius-xl border border-border bg-background px-4 py-3 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:inset-x-auto sm:right-6 sm:top-24 sm:w-[380px]"
    >
      <div className="flex items-center gap-3">
        {funding.status === "funding" ? (
          <LoaderCircle
            aria-hidden="true"
            className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none"
          />
        ) : funding.status === "funded" ? (
          <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-500" strokeWidth={2.75} />
        ) : null}
        <p className="min-w-0 flex-1 text-[14px] leading-5 text-foreground">{message}</p>
        {funding.status === "failed" ? (
          <button
            type="button"
            onClick={() => void retryTestnetFunding()}
            className="shrink-0 text-[14px] font-medium text-brand underline-offset-4 hover:underline"
          >
            {t("Retry")}
          </button>
        ) : null}
        {funding.status !== "funding" ? (
          <button
            type="button"
            onClick={dismissTestnetFunding}
            aria-label={t("Dismiss")}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  )
}
