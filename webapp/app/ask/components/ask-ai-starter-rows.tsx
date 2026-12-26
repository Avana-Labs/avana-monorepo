"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { ASK_AI_SUGGESTIONS, askAISuggestionsFor } from "./ask-ai-suggestions"

export const ASK_AI_STARTERS = ASK_AI_SUGGESTIONS.slice(0, 3)

export function AskAIStarterRows({ onPick, className, guest = false }: { onPick?: (prompt: string) => void; className?: string; guest?: boolean }) {
  const { t } = useTranslation()
  const starters = guest ? askAISuggestionsFor(true).slice(0, 3) : ASK_AI_STARTERS
  return (
    <div className={cn("flex flex-col pb-2", className)} data-testid="ask-ai-starters">
      {starters.map(({ icon: Icon, prompt }) => (
        <button
          key={prompt}
          type="button"
          tabIndex={onPick ? undefined : -1}
          onClick={onPick ? () => onPick(t(prompt)) : undefined}
          className="flex h-12 min-w-0 items-center gap-3.5 rounded-xl px-3 text-left text-[15px] leading-5 text-foreground transition-colors hover:bg-muted active:bg-muted"
        >
          <Icon className="size-[18px] shrink-0 text-muted-foreground" />
          <span className="truncate">{t(prompt)}</span>
        </button>
      ))}
    </div>
  )
}
