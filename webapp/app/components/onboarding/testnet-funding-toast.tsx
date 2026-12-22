"use client"

import { usePathname } from "next/navigation"
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react"
import { LoaderCircle, X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { lastLpLine, useLpGreeting } from "@/app/lib/onboarding/last-lp-line"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import {
  dismissTestnetFunding,
  resumeTestnetFunding,
  retryTestnetFunding,
  useTestnetFunding,
  type TestnetFunding,
} from "@/app/lib/onboarding/testnet-funding"
import { cn } from "@/lib/utils"
import { DrawnCheck } from "@/app/components/motion/drawn-check"

/** How long the "funds are in your wallet" and "no faucet" notes stay before they close themselves. */
export const FUNDING_NOTE_MS = 8_000

// How many in-page notices (`TestnetFundingNotice`) are mounted. While one is, its page shows the grant's status in
// its own flow and the site-wide toast stays hidden, so the status never sits over that page's content.
let inPageNotices = 0
const inPageListeners = new Set<() => void>()

function setInPageNotices(next: number) {
  inPageNotices = next
  for (const listener of [...inPageListeners]) listener()
}

function subscribeInPage(listener: () => void) {
  inPageListeners.add(listener)
  return () => {
    inPageListeners.delete(listener)
  }
}

function useInPageNoticeShown(): boolean {
  return useSyncExternalStore(
    subscribeInPage,
    () => inPageNotices > 0,
    () => false,
  )
}

/**
 * The grant's line: sending, landed, failed with Retry, or no faucet on this network; closable once it is not sending.
 * A wallet that came in from the onboarding with LPs still on their way reads the done screen's own line while they
 * are sent (`lastLpLine`), then the landed note.
 */
function FundingStatusLine({ funding }: { funding: Exclude<TestnetFunding, { status: "idle" }> }) {
  const { t } = useTranslation()
  const greeting = useLpGreeting()
  const message =
    funding.status === "funding"
      ? greeting
        ? lastLpLine(t, greeting)
        : t("Sending test funds to your wallet…")
      : funding.status === "funded"
        ? t("Your test funds are in your wallet.")
        : funding.status === "failed"
          ? funding.partial
            ? t("Some of your test funds did not arrive.")
            : t("Test funds could not be sent.")
          : t("This network has no faucet yet.")
  return (
    <div className="flex items-center gap-3">
      {funding.status === "funding" ? (
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none" />
      ) : funding.status === "funded" ? (
        <span className="check-pop inline-flex" data-checked="true">
          <DrawnCheck drawn drawIn className="size-4 shrink-0 text-brand" strokeWidth={2.75} />
        </span>
      ) : null}
      {/* Each new status line rises in out of a blur. */}
      <p key={message} className="text-swap-in min-w-0 flex-1 text-[14px] leading-5 text-foreground">
        {message}
      </p>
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
          className="tap-area relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

/**
 * The background grant of "Enter the testnet", in the site chrome so it outlives the onboarding page: sending, landed,
 * failed with Retry, or no faucet on this network. A reload picks up a grant this browser left running or failed.
 * It keeps running the grant's resume and its self-closing notes on every page, and hides itself while the page shows
 * the status in its own flow (`TestnetFundingNotice`) and on the onboarding page, whose own card shows the grant.
 */
export function TestnetFundingToast() {
  const funding = useTestnetFunding()
  const mode = useNetworkMode()
  const wallet = useSiweToken()?.wallet
  const inPage = useInPageNoticeShown()
  // The onboarding page shows the grant's progress in its own card; the toast would repeat it and, on phones, cover it.
  const pathname = usePathname()
  const onboarding = pathname === "/onboarding" || Boolean(pathname?.startsWith("/onboarding/"))

  useEffect(() => {
    if (wallet && mode !== "sandbox") resumeTestnetFunding(wallet)
  }, [mode, wallet])

  useEffect(() => {
    if (funding.status !== "funded" && funding.status !== "unavailable") return
    const timer = window.setTimeout(dismissTestnetFunding, FUNDING_NOTE_MS)
    return () => window.clearTimeout(timer)
  }, [funding.status])

  if (funding.status === "idle" || mode === "sandbox" || inPage || onboarding) return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="testnet-funding-toast"
      data-state={funding.status}
      // Under the header, never over a card's buttons, which sit at the bottom of the card and the screen.
      className="toast-in fixed inset-x-4 top-20 z-[60] rounded-radius-xl border border-border bg-background px-4 py-3 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:inset-x-auto sm:right-6 sm:top-24 sm:w-[380px]"
    >
      <FundingStatusLine funding={funding} />
    </div>
  )
}

/**
 * The grant's status as a notice in the page's own flow, for a page whose content the floating toast would cover
 * (Portfolio 2's right rail): it takes its own space and pushes the page down. While it is mounted, the site-wide toast
 * stays hidden; the toast still closes the landed note after `FUNDING_NOTE_MS`.
 */
export function TestnetFundingNotice({ className }: { className?: string }) {
  const funding = useTestnetFunding()
  const mode = useNetworkMode()

  // Before paint, so the floating toast never shows for a frame beside this notice.
  useLayoutEffect(() => {
    setInPageNotices(inPageNotices + 1)
    return () => setInPageNotices(inPageNotices - 1)
  }, [])

  if (funding.status === "idle" || mode === "sandbox") return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="testnet-funding-notice"
      data-state={funding.status}
      // The Portfolio's own in-page notice box (DashboardAccessNotice).
      className={cn("rounded-[20px] border border-border bg-surface px-5 py-4", className)}
    >
      <FundingStatusLine funding={funding} />
    </div>
  )
}
