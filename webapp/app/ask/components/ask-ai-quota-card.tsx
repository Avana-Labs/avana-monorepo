"use client"

import { useRouter } from "next/navigation"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { triggerPageLoading } from "@/app/lib/page-loading"
import { QuotaBanner } from "@/components/elements/quota-banner"
import { SITE_LINKS } from "@/app/components/site-chrome/site-links"

export type AskAIQuota = { used: number; limit: number; resetsAt: number }

// The last count this device saw: the loading view and the list draw the card from it until the live count arrives, so "N messages left · Need Help?" never disappears on a reload.
const QUOTA_STORAGE_KEY = "avana.ask-ai.quota"

const DAY_MS = 24 * 60 * 60 * 1_000

/** The quota as of now: past its reset a count is yesterday's, so the day's messages are back and the reset moves to the next one ahead. */
export function currentAskAIQuota<Q extends AskAIQuota>(quota: Q, now = Date.now()): Q {
  if (!(quota.resetsAt <= now)) return quota
  const days = Math.floor((now - quota.resetsAt) / DAY_MS) + 1
  return { ...quota, used: 0, resetsAt: quota.resetsAt + days * DAY_MS }
}

export function readAskAIQuota(): AskAIQuota | null {
  try {
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY)
    if (!raw) return null
    const quota = JSON.parse(raw) as Partial<AskAIQuota>
    if (typeof quota.used !== "number" || typeof quota.limit !== "number" || typeof quota.resetsAt !== "number") return null
    return currentAskAIQuota(quota as AskAIQuota)
  } catch {
    return null
  }
}

export function saveAskAIQuota(quota: AskAIQuota) {
  try {
    window.localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(quota))
  } catch {
    // Storage can be blocked (private mode): the card then waits for the live count.
  }
}

function formatResetTime(resetsAt: number): string {
  return formatDate(new Date(resetsAt), {
    ...(new Date(resetsAt).toDateString() === new Date().toDateString() ? {} : { weekday: "short" as const }),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
}

export function AskAIQuotaCard({ quota: given, className }: { quota: AskAIQuota; className?: string }) {
  const quota = currentAskAIQuota(given)
  const router = useRouter()
  const { t } = useTranslation()
  const resetsIn = formatResetTime(quota.resetsAt)
  return (
    <QuotaBanner
      used={quota.used}
      limit={quota.limit}
      unit="messages"
      // "1 message left", never "1 messages left".
      leftLabel={(left) => (left === 1 ? t("{count} message left") : t("{count} messages left")).replace("{count}", String(left))}
      resetsIn={resetsIn}
      resetsLabel={t("Resets at {time}").replace("{time}", resetsIn)}
      upgradeLabel={t("Need Help?")}
      onUpgrade={() => {
        triggerPageLoading()
        router.push("/support-center")
      }}
      className={className ?? "mt-3 max-w-none shrink-0"}
    />
  )
}

export function AskAIBetaNote({ className = "mt-3" }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <p
      data-testid="ask-ai-beta-note"
      className={`mb-0 shrink-0 rounded-xl border border-border/60 bg-card p-3 text-[12px] leading-[18px] text-muted-foreground shadow-sm ${className}`}
    >
      <span className="mr-1.5 inline-flex h-[18px] items-center rounded-full bg-brand-light/40 px-1.5 text-[11px] font-medium text-brand">
        {t("Beta")}
      </span>
      {t("Ask AI can make mistakes, so check important figures.")}{" "}
      <a href={SITE_LINKS.x} target="_blank" rel="noopener noreferrer" className="tap-area-y relative whitespace-nowrap text-foreground underline-offset-2 [--tap-min:32px] hover:underline">
        {t("Share feedback on X")}
      </a>
    </p>
  )
}
