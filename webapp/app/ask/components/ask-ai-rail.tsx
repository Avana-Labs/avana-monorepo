"use client"

import { CalendarClock, Plus, Search } from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

const RAIL_BUTTON =
  "inline-flex size-9 items-center justify-center rounded-lg text-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none"

/** The sidebar toggle's glyph (ask-ai-thread's header uses the same): a box with its bar on the left. */
export function AskAISidebarGlyph() {
  return (
    <span aria-hidden className="relative block h-4 w-[18px] rounded-[3px] border border-current">
      <span className="absolute bottom-0 left-[5px] top-0 border-l border-current" />
    </span>
  )
}

/**
 * The thin column of icons left when the chat list is closed, from 768px (Josue, 23 Dec, as ChatGPT's): open the
 * list, a new chat, search the chats, Check-ins. Hidden on phones and while the list is open. The loading view draws
 * it too (without the actions it cannot run yet), so the page takes over without a move.
 */
export function AskAIRail({
  onOpen,
  onNewChat,
  onSearch,
  onCheckins,
  className,
}: {
  onOpen?: () => void
  onNewChat?: () => void
  onSearch?: () => void
  onCheckins?: () => void
  className?: string
}) {
  const { t } = useTranslation()
  const items = [
    { label: t("New chat"), icon: Plus, onClick: onNewChat, testId: "ask-ai-rail-new" },
    { label: t("Search"), icon: Search, onClick: onSearch, testId: "ask-ai-rail-search" },
    { label: t("Check-ins"), icon: CalendarClock, onClick: onCheckins, testId: "ask-ai-rail-checkins" },
  ]
  return (
    <nav
      data-testid="ask-ai-rail"
      className={cn("hidden w-[52px] shrink-0 flex-col items-center bg-muted/20 md:flex", className)}
    >
      <div className="flex h-12 shrink-0 items-center">
        <button type="button" aria-label="Open sidebar" title="Open sidebar" onClick={onOpen} className={RAIL_BUTTON}>
          <AskAISidebarGlyph />
        </button>
      </div>
      <div className="flex flex-col items-center gap-1">
        {items.map(({ label, icon: Icon, onClick, testId }) => (
          <button
            key={testId}
            type="button"
            aria-label={label}
            title={label}
            onClick={onClick}
            className={RAIL_BUTTON}
            data-testid={testId}
          >
            <Icon className="size-[18px]" aria-hidden />
          </button>
        ))}
      </div>
    </nav>
  )
}
