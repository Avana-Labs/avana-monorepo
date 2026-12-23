"use client"

import { Clock } from "lucide-react"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** When a pause ends, in the viewer's language and clock; the weekday too when it is not today. */
function formatPauseEnd(until: number): string {
  return formatDate(new Date(until), {
    ...(new Date(until).toDateString() === new Date().toDateString() ? {} : { weekday: "short" as const }),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
}

/**
 * The note in place of an answer while Ask AI's bot guard pauses this session (ASK_AI_PAUSED, convex
 * lib/askAI/botGuard.ts). Calm, not an error: the rest of Avana works as normal.
 */
export function AskAIPausedNote({ until }: { until: number }) {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      data-testid="ask-ai-paused-note"
      className="flex w-full max-w-md items-start gap-2.5 rounded-2xl bg-muted px-4 py-3 text-[13px] leading-snug text-muted-foreground"
    >
      <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        {t(
          "Ask AI is paused for this session until {time} because of unusually fast activity. Everything else in Avana works as normal.",
        ).replace("{time}", formatPauseEnd(until))}
      </p>
    </div>
  )
}
