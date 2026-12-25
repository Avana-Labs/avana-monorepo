"use client"

import { usePathname } from "next/navigation"
import { useEffect } from "react"
import { LoaderCircle } from "@/app/components/icons"
import { NOTICE_LINK_CLASS, NOTICE_RANK, NoticeStrip, useTakeNoticePlace } from "@/app/components/network-mode/network-notice"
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
import { DrawnCheck } from "@/app/components/motion/drawn-check"

/** How long the "funds are in your wallet" and "no faucet" notes stay before they close themselves. */
export const FUNDING_NOTE_MS = 8_000

/**
 * The grant's line: sending, landed, failed with Retry, or no faucet on this network. A wallet that came in from the
 * onboarding with LPs still on their way reads the done screen's own line while they are sent (`lastLpLine`), then
 * the landed note.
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
    <>
      <span role="status" aria-live="polite" className="inline-flex min-w-0 items-center gap-1.5 text-center text-[13px] font-medium leading-5 text-foreground">
        {funding.status === "funding" ? (
          <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin text-brand motion-reduce:animate-none" />
        ) : funding.status === "funded" ? (
          <span className="check-pop inline-flex" data-checked="true">
            <DrawnCheck drawn drawIn className="size-3.5 shrink-0 text-brand" strokeWidth={2.75} />
          </span>
        ) : null}
        {/* Each new status line rises in out of a blur. */}
        <span key={message} className="text-swap-in">
          {message}
        </span>
      </span>
      {funding.status === "failed" ? (
        <button type="button" onClick={() => void retryTestnetFunding()} className={NOTICE_LINK_CLASS}>
          {t("Retry")}
        </button>
      ) : null}
    </>
  )
}

/**
 * The background grant of "Enter the testnet", in the site chrome so it outlives the onboarding page: sending, landed,
 * failed with Retry, or no faucet on this network. A reload picks up a grant this browser left running or failed.
 * It shows in the notice place under the header, in the notices' one look, and keeps running the grant's resume and
 * its self-closing notes on every page. The onboarding page's own card shows the grant there, so it stays hidden.
 */
export function TestnetFundingNotice() {
  const funding = useTestnetFunding()
  const mode = useNetworkMode()
  const wallet = useSiweToken()?.wallet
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

  const shows = useTakeNoticePlace(funding.status !== "idle" && mode !== "sandbox" && !onboarding, NOTICE_RANK.testFunds)
  if (!shows || funding.status === "idle") return null
  return (
    <NoticeStrip testId="testnet-funding-notice" onDismiss={funding.status === "funding" ? undefined : dismissTestnetFunding}>
      <FundingStatusLine funding={funding} />
    </NoticeStrip>
  )
}
