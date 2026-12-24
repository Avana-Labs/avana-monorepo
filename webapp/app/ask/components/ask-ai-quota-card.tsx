"use client"

import { useRouter } from "next/navigation"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { triggerPageLoading } from "@/app/lib/page-loading"
import { QuotaBanner } from "@/components/elements/quota-banner"
import { SITE_LINKS } from "@/app/components/site-chrome/site-links"

export type AskAIQuota = { used: number; limit: number; resetsAt: number }

// The last count this device saw: the loading view and the list draw the card from it until the live count arrives,
// so "N messages left · Need Help?" never disappears on a reload (Josue, 22 Dec).
const QUOTA_STORAGE_KEY = "avana.ask-ai.quota"

const DAY_MS = 24 * 60 * 60 * 1_000

/**
 * The quota as of now: past its reset a count is yesterday's, so the day's messages are back and the reset moves to the
 * next one ahead. "1 message left · Resets at 7:00 PM" showed at 8:33 PM until a send refreshed it.
 */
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

/** When the messages come back, in the viewer's language and clock (`formatDate` reads the active locale). */
function formatResetTime(resetsAt: number): string {
  return formatDate(new Date(resetsAt), {
    ...(new Date(resetsAt).toDateString() === new Date().toDateString() ? {} : { weekday: "short" as const }),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
}

/** The usage card: messages left, when they reset, and the way to the Support Center (Ask AI's right panel). */
export function AskAIQuotaCard({ quota: given, className }: { quota: AskAIQuota; className?: string }) {
  const quota = currentAskAIQuota(given)
  const router = useRouter()
  const { t } = useTranslation()
  // A reset on a later day names it ("Wed 7:00 PM EST"): a bare "7:00 PM" at 8:33 PM read as one already gone by. In
  // the viewer's language and clock ("qua., 19:00 BRT").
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
      // The footer card keeps its full height under a long thread list and clears the list above it; it was cut off at
      // the sidebar's bottom edge (SQ24).
      className={className ?? "mt-3 max-w-none shrink-0"}
    />
  )
}

/**
 * The chat list's footer, where the usage card was (it moved to the right panel, Josue 23 Dec): Ask AI is in beta, can
 * be wrong, and feedback goes to Avana on X.
 */
export function AskAIBetaNote({ className = "mt-3" }: { className?: string }) {
  const { t } = useTranslation()
  return (
    // Its own white card at the foot of the sidebar (Josue, 23 Dec), so it reads apart from the chats above it.
    <p
      data-testid="ask-ai-beta-note"
      className={`mb-0 shrink-0 rounded-xl border border-border/60 bg-card p-3 text-[12px] leading-[18px] text-muted-foreground shadow-sm ${className}`}
    >
      <span className="mr-1.5 inline-flex h-[18px] items-center rounded-full bg-brand/10 px-1.5 text-[11px] font-medium text-brand">
        {t("Beta")}
      </span>
      {t("Ask AI can make mistakes, so check important figures.")}{" "}
      <a href={SITE_LINKS.x} target="_blank" rel="noopener noreferrer" className="tap-area-y relative whitespace-nowrap text-foreground underline-offset-2 [--tap-min:32px] hover:underline">
        {t("Share feedback on X")}
      </a>
    </p>
  )
}
