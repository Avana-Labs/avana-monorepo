"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { ArrowRight, Check } from "@/app/components/icons"
import { NOTICE_LINK_CLASS, NOTICE_RANK, NoticeStrip, useTakeNoticePlace } from "@/app/components/network-mode/network-notice"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { criticalLine, itemCopy, type DigestItem } from "./notification-digest"
import { useDigestFormatters } from "./notifications-panel"
import { useNotificationDigest } from "./use-notification-digest"

const DISMISSED_KEY = "avana-critical-dismissed"
const TOASTED_KEY = "avana-good-news-toasted"
/** A dismissed moment comes back once health falls this much further. */
export const REOPEN_DROP = 0.02
const TOAST_MS = 8_000

type Dismissed = { id: string; hf: number }

function readDismissed(): Dismissed | null {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_KEY)
    return raw ? (JSON.parse(raw) as Dismissed) : null
  } catch {
    return null
  }
}

/** Whether a dismissal still hides the moment: the same position, and its health no lower than when dismissed. */
export function stillDismissed(item: DigestItem, dismissed: Dismissed | null): boolean {
  if (!dismissed || dismissed.id !== item.id) return false
  return typeof item.healthFactor !== "number" || item.healthFactor > dismissed.hf - REOPEN_DROP
}

/**
 * The critical moment, on every page: a position close to liquidation, in a personal line with one link. It is the
 * only liquidation notice, and it shows in the Sandbox / Sepolia notice's place and look, in place of that notice. It
 * can be dismissed for the visit; it comes back if health keeps falling. Good news that has a deadline (a finished
 * Umbrella cooldown) shows once in the same place, for a short while.
 */
export function CriticalMomentBanner() {
  const { t } = useTranslation()
  const { digest } = useNotificationDigest()
  const formatters = useDigestFormatters()
  const [dismissed, setDismissed] = useState<Dismissed | null>(null)
  const [toast, setToast] = useState<DigestItem | null>(null)
  useEffect(() => setDismissed(readDismissed()), [])

  const cooldown = digest?.needs.find((n) => n.kind === "cooldown-ready")
  useEffect(() => {
    if (!cooldown) return
    let seen: string[] = []
    try {
      seen = JSON.parse(window.localStorage.getItem(TOASTED_KEY) ?? "[]") as string[]
    } catch {
      // Storage off: toast again next time.
    }
    if (seen.includes(cooldown.id)) return
    window.localStorage.setItem(TOASTED_KEY, JSON.stringify([...seen, cooldown.id].slice(-50)))
    setToast(cooldown)
    const timer = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  const critical = digest?.critical ?? null
  const copy = critical ? itemCopy(critical, t, formatters) : null
  // A slow or failed network switch keeps the place while it lasts: it is about the page itself.
  const showBanner = useTakeNoticePlace(Boolean(critical && copy && !stillDismissed(critical, dismissed)), NOTICE_RANK.liquidation)
  const showToast = useTakeNoticePlace(Boolean(toast), NOTICE_RANK.goodNews)

  return (
    <>
      {showBanner && critical && copy ? (
        <NoticeStrip
          testId="critical-moment-banner"
          onDismiss={() => {
            const next = { id: critical.id, hf: typeof critical.healthFactor === "number" ? critical.healthFactor : 0 }
            try {
              window.sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(next))
            } catch {
              // Storage off: it comes back on the next page load.
            }
            setDismissed(next)
          }}
        >
          <span role="alert" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
            {critical.preview ? <span className="me-1.5 text-muted-foreground">{t("Preview")}</span> : null}
            {criticalLine(critical, digest?.name ?? null, t)}
          </span>
          <Link href={critical.href} className={NOTICE_LINK_CLASS}>
            {copy.button}
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </NoticeStrip>
      ) : null}
      {showToast && toast ? (
        <NoticeStrip testId="good-news-toast" onDismiss={() => setToast(null)}>
          <span role="status" className="inline-flex min-w-0 items-center gap-1.5 text-center text-[13px] font-medium leading-5 text-foreground">
            <Check aria-hidden className="size-3.5 shrink-0 text-emerald-500" strokeWidth={2.75} />
            {itemCopy(toast, t, formatters).body}
          </span>
          <Link href={toast.href} onClick={() => setToast(null)} className={NOTICE_LINK_CLASS}>
            {t("Withdraw now")}
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </NoticeStrip>
      ) : null}
    </>
  )
}
