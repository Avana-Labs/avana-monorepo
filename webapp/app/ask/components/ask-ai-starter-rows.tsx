"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { ASK_AI_SUGGESTIONS } from "./ask-ai-suggestions"

/** The three starters a new chat offers on a phone (Josue, 23 Dec, as ChatGPT's): markets, positions, borrowing. */
export const ASK_AI_STARTERS = ASK_AI_SUGGESTIONS.slice(0, 3)

/**
 * Plain rows (an icon and the question, no cards) just above the input of a new chat on a phone. A tap asks it. The
 * loading view draws the same rows without `onPick`, so nothing moves when the page takes over.
 */
export function AskAIStarterRows({ onPick, className }: { onPick?: (prompt: string) => void; className?: string }) {
  const { t } = useTranslation()
  return (
    <div className={cn("flex flex-col pb-2", className)} data-testid="ask-ai-starters">
      {ASK_AI_STARTERS.map(({ icon: Icon, prompt }) => (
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
