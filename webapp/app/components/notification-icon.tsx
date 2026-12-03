"use client"

import { AlertCircle } from "@/app/components/icons"
import { notificationIcon as categoryGlyph, type NotificationRow } from "@/app/components/site-chrome/notification-feed"
import { TokenIcon } from "@/app/components/token-icon"
import { resolveNotificationIcon } from "@/app/lib/notifications/notification-icon"
import { cn } from "@/lib/utils"

/**
 * A notification's icon, drawn from the shared resolver (`app/lib/notifications/notification-icon.ts`) with the
 * `TokenIcon` Activity and the market lists use: one token, or a pair overlapping as Activity draws pools. A health
 * alert or a failure keeps its amber or red badge on the icon. Only a notification that names no token (a backend
 * sentence) falls back to its category's glyph.
 */
export function NotificationIcon({
  row,
  className,
}: {
  row: Pick<NotificationRow, "kind" | "category" | "body">
  className?: string
}) {
  const { symbols, badge } = resolveNotificationIcon(row)
  const glyph = categoryGlyph(row)
  const Glyph = glyph.icon

  return (
    <span
      data-testid="notification-icon"
      data-badge={badge ?? undefined}
      className={cn("relative inline-flex h-7 shrink-0 items-center", symbols.length === 2 ? "w-10" : "w-7", className)}
      aria-hidden
    >
      {symbols.length === 2 ? (
        <>
          <TokenIcon symbol={symbols[0]} size="sm" className="absolute left-0 top-0.5 z-10" />
          <TokenIcon symbol={symbols[1]} size="sm" className="absolute left-3.5 top-0.5" />
        </>
      ) : symbols.length === 1 ? (
        <TokenIcon symbol={symbols[0]} size="sm" className="mx-auto" />
      ) : (
        <span
          data-testid="notification-icon-glyph"
          className="grid size-7 place-items-center rounded-full bg-surface-inset"
        >
          <Glyph className={cn("size-4", glyph.tone)} />
        </span>
      )}
      {badge ? (
        <span
          data-testid="notification-icon-badge"
          className="absolute -bottom-0.5 -right-0.5 z-20 grid size-3.5 place-items-center rounded-full bg-background"
        >
          <AlertCircle className={cn("size-3", badge === "warning" ? "text-amber-500" : "text-destructive")} />
        </span>
      ) : null}
    </span>
  )
}
