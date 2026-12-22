"use client"

import { ThreadPrimitive } from "@assistant-ui/react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ASK_AI_CHIP_CLASS, ASK_AI_STARTER_ROW_CLASS, ASK_AI_SUGGESTIONS } from "./ask-ai-suggestions"

/** The empty chat's starters: one row of labelled pills. A pill sends its prompt; hovering or focusing previews it. */
export function AskAIStarterChips({
  onPreview,
  onPick,
}: {
  onPreview: (prompt: string | null) => void
  onPick: () => void
}) {
  const { t } = useTranslation()
  return (
    <div
      className={ASK_AI_STARTER_ROW_CLASS}
      data-testid="ask-ai-starters"
      onMouseLeave={() => onPreview(null)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onPreview(null)
      }}
    >
      {ASK_AI_SUGGESTIONS.map(({ icon: Icon, label, prompt }) => {
        const text = t(prompt)
        return (
          <ThreadPrimitive.Suggestion
            key={label}
            prompt={text}
            send
            title={text}
            aria-label={`${t(label)}: ${text}`}
            onMouseEnter={() => onPreview(text)}
            onFocus={() => onPreview(text)}
            onClick={onPick}
            className={ASK_AI_CHIP_CLASS}
          >
            <Icon className="size-4" aria-hidden />
            {t(label)}
          </ThreadPrimitive.Suggestion>
        )
      })}
    </div>
  )
}
