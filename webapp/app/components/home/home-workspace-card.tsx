"use client"

import { type ReactNode } from "react"
import type { HomeMode } from "@/app/lib/home-view-model"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { PhonePinnedButtonContext } from "@/app/components/action-page/phone-pinned-button"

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
  return (
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-12 pt-14 md:pb-16 md:pt-14 lg:min-h-[calc(100dvh-104px-var(--notice-band,0px))] lg:pb-6 lg:pt-[clamp(24px,calc(100dvh-530px),128px)]">
      <div className="w-full max-w-[480px] lg:max-w-[460px]" data-testid="home-workspace-card" data-wave-surface="">
        <div className="flex items-center justify-between gap-3">
          {/* The detail pages' tabs: plain words, the active one on the light gray fill. */}
          <DetailActionTabs
            className="min-w-0 flex-1"
            items={HOME_MODE_ITEMS.map((item) => ({ id: item.value, label: item.label }))}
            value={mode}
            onChange={(value) => onModeChange(value)}
            ariaLabel="Swap actions"
            // Five tabs fit a 375px phone at 10px sides.
            tabClassName="max-sm:px-2.5"
          />
        </div>

        {/* Below lg every tab's main button sits in the one bar pinned to the screen's bottom, Swap's and the Trade tabs' alike; the room under the form keeps it from covering the last line. */}
        <PhonePinnedButtonContext.Provider value>
          <div className="mt-3 flex flex-col gap-2">{children}</div>
        </PhonePinnedButtonContext.Provider>
        <div aria-hidden className="h-[calc(env(safe-area-inset-bottom)+6rem)] lg:hidden" data-testid="home-pinned-button-room" />
      </div>
    </section>
  )
}
