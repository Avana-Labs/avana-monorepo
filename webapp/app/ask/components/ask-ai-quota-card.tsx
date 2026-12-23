"use client"

import { useRouter } from "next/navigation"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { triggerPageLoading } from "@/app/lib/page-loading"
import { QuotaBanner } from "@/components/elements/quota-banner"

export type AskAIQuota = { used: number; limit: number; resetsAt: number }

// The last count this device saw: the loading view and the list draw the card from it until the live count arrives,
// so "N messages left · Need Help?" never disappears on a reload (Josue, 22 Dec).
const QUOTA_STORAGE_KEY = "avana.ask-ai.quota"

export function readAskAIQuota(): AskAIQuota | null {
  try {
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY)
    if (!raw) return null
    const quota = JSON.parse(raw) as Partial<AskAIQuota>
    if (typeof quota.used !== "number" || typeof quota.limit !== "number" || typeof quota.resetsAt !== "number") return null
    // Past its reset the stored count is stale: the day's messages are back.
    return quota.resetsAt > Date.now() ? (quota as AskAIQuota) : { ...quota, used: 0 } as AskAIQuota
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

/** The sidebar's footer card: messages left, when they reset, and the way to the Support Center. */
export function AskAIQuotaCard({ quota }: { quota: AskAIQuota }) {
  const router = useRouter()
  const { t } = useTranslation()
  return (
    <QuotaBanner
      used={quota.used}
      limit={quota.limit}
      unit="messages"
      // "1 message left", never "1 messages left".
      leftLabel={(left) => (left === 1 ? t("{count} message left") : t("{count} messages left")).replace("{count}", String(left))}
      resetsIn={formatDate(new Date(quota.resetsAt), { hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
      upgradeLabel="Need Help?"
      onUpgrade={() => {
        triggerPageLoading()
        router.push("/support-center")
      }}
      // The footer card keeps its full height under a long thread list and clears the list above it; it was cut off at
      // the sidebar's bottom edge (SQ24).
      className="mt-3 max-w-none shrink-0"
    />
  )
}
