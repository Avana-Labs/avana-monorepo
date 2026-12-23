"use client"

import { type ReactNode } from "react"
import type { HomeMode } from "@/app/lib/home-view-model"
import { ActionWorkspaceTabs } from "@/app/components/action-page/action-workspace-tabs"
import { NetworkBadge } from "@/app/components/network-badge"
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
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-12 pt-14 md:pb-16 md:pt-14 lg:min-h-[calc(100dvh-5rem)] lg:pt-[128px]">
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
          {/* On the tab row at every width; the tabs take what is left (SM-1: it must not cover the fifth tab).
              On a phone it drops its icon so the five tabs and the badge fit with a clear gap. */}
          <div className="shrink-0">
            <NetworkBadge size="compact" iconOnPhone={false} />
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2">{children}</div>
      </div>
    </section>
  )
}
