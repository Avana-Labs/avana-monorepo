"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { setAppSettings, useAppSettings } from "@/app/lib/settings/app-settings"
import { cn } from "@/lib/utils"

/** Fast or Thorough for the next answers (neither pressed: the app picks per question); pressed again, it goes back to that. */
export function AskAISpeedSwitch() {
  const { t } = useTranslation()
  const { askAiModel } = useAppSettings()
  return (
    <span role="group" aria-label={t("Answer speed")} className="inline-flex items-center rounded-full border border-border/70 p-px" data-testid="ask-ai-speed-switch">
      {(["fast", "thorough"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={askAiModel === option}
          onClick={() => setAppSettings({ askAiModel: askAiModel === option ? "auto" : option })}
          className={cn(
            "h-[18px] rounded-full px-2 text-[11px] leading-none transition-colors hover:text-foreground",
            askAiModel === option ? "bg-muted font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          {option === "fast" ? t("Fast") : t("Thorough")}
        </button>
      ))}
    </span>
  )
}
