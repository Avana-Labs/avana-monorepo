"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { AlertTriangle, Check, X } from "@/app/components/icons"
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
 * The critical moment, on every page: a position close to liquidation, in a personal line with one button. It can be
 * dismissed for the visit; it comes back if health keeps falling. Good news that has a deadline (a finished Umbrella
 * cooldown) shows once as a small toast.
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
  const showBanner = critical && !stillDismissed(critical, dismissed)
  const copy = critical ? itemCopy(critical, t, formatters) : null

  return (
    <>
      {showBanner && copy ? (
        <div
          role="alert"
          data-testid="critical-moment-banner"
          className="flex flex-wrap items-center gap-3 border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-foreground sm:px-6"
        >
          <AlertTriangle className="size-4 shrink-0 text-destructive" />
          <p className="mb-0 min-w-0 flex-1 text-[14px] font-medium">
            {critical.preview ? (
              <span className="me-2 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{t("Preview")}</span>
            ) : null}
            {criticalLine(critical, digest?.name ?? null, t)}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href={critical.href}
              className="inline-flex h-9 items-center justify-center rounded-full bg-brand px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
            >
              {copy.button}
            </Link>
            <button
              type="button"
              aria-label={t("Dismiss")}
              onClick={() => {
                const next = { id: critical.id, hf: typeof critical.healthFactor === "number" ? critical.healthFactor : 0 }
                try {
                  window.sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(next))
                } catch {
      // Storage off: toast again next time.
    }
                setDismissed(next)
              }}
              className="tap-area relative inline-flex size-9 items-center justify-center rounded-full transition-colors hover:bg-destructive/10"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      ) : null}
      {toast ? (
        <div
          role="status"
          data-testid="good-news-toast"
          className="fixed inset-x-4 top-20 z-[60] flex items-center gap-3 rounded-radius-xl border border-border bg-background px-4 py-3 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:inset-x-auto sm:right-6 sm:top-24 sm:w-[380px]"
        >
          <Check aria-hidden className="size-4 shrink-0 text-emerald-500" strokeWidth={2.75} />
          <p className="mb-0 min-w-0 flex-1 text-[14px] leading-5 text-foreground">{itemCopy(toast, t, formatters).body}</p>
          <Link href={toast.href} onClick={() => setToast(null)} className="shrink-0 text-[14px] font-medium text-brand underline-offset-4 hover:underline">
            {t("Withdraw now")}
          </Link>
        </div>
      ) : null}
    </>
  )
}
