"use client"

import { type ReactNode } from "react"
import type { HomeMode } from "@/app/lib/home-view-model"
import { ActionWorkspaceTabs } from "@/app/components/action-page/action-workspace-tabs"
import { useTranslation } from "@/app/lib/i18n/use-translation"

export const HOME_MODE_ITEMS: Array<{ value: HomeMode; label: string }> = [
  { value: "swap", label: "Swap" },
  { value: "borrow", label: "Borrow" },
  { value: "repay", label: "Repay" },
  { value: "claim", label: "Collect" },
  { value: "remove", label: "Remove" },
]

export function HomeWorkspaceCard({
  mode,
  onModeChange,
  children,
}: {
  mode: HomeMode
  onModeChange: (mode: HomeMode) => void
  children: ReactNode
}) {
  const { t } = useTranslation()

  return (
    // From lg the card sits 128px under the notice band on a tall screen and moves up on a short one (a 1366×768 or
    // 1280×720 monitor), so the whole card and its fee line show above the footer without a scroll; only a review,
    // which is taller, may scroll. The page is the window's height exactly: the 48px header, the 24px notice band and
    // the 32px footer bar take the rest.
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-12 pt-14 md:pb-16 md:pt-14 lg:min-h-[calc(100dvh-104px)] lg:pb-6 lg:pt-[clamp(24px,calc(100dvh-530px),128px)]">
      <div className="w-full max-w-[480px] lg:max-w-[460px]" data-testid="home-workspace-card" data-wave-surface="">
        <div className="flex items-center justify-between gap-3">
          <ActionWorkspaceTabs
            className="min-w-0 flex-1"
            items={HOME_MODE_ITEMS.map((item) => ({ id: item.value, label: item.label }))}
            value={mode}
            onChange={(value) => onModeChange(value as HomeMode)}
            ariaLabel={t("Swap actions")}
            withIcons
            revealLabels
          />
        </div>

        <div className="mt-3 flex flex-col gap-2">{children}</div>
      </div>
    </section>
  )
}
