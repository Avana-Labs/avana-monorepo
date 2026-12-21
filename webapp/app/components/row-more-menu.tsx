"use client"

import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ActionIcon } from "@/app/components/action-icon"
import { MoreHorizontal } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

/** One entry of a row's "more" menu: its translated label, its action's English name in ActionIcon, its page. */
export type RowMoreItem = { label: string; icon: string; href: string }

/**
 * A list row's other actions, as Aave's rows: a "⋯" button beside the row's main button, opening a roomy menu, each
 * entry its icon before its label. The one pattern on Earn, Borrow, Loop and Portfolio, at every width. The menu is
 * portalled (never cut by the table) and Radix gives it Escape, outside click and arrow keys.
 */
export function RowMoreMenu({
  items,
  label,
  className,
}: {
  items: readonly RowMoreItem[]
  /** The button's name for screen readers ("Manage WETH / USDC"). */
  label: string
  className?: string
}) {
  if (items.length === 0) return null
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          data-testid="row-more-menu"
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted data-[state=open]:text-foreground",
            className,
          )}
        >
          <MoreHorizontal className="size-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        collisionPadding={12}
        onClick={(event) => event.stopPropagation()}
        className="min-w-[13rem] rounded-xl p-1.5 shadow-elev-2"
      >
        {items.map((item) => (
          <DropdownMenuItem
            key={`${item.icon}:${item.href}`}
            asChild
            className="h-10 cursor-pointer gap-3 rounded-lg px-3 text-[14px] font-medium [&_svg]:size-4 [&_svg]:text-muted-foreground"
          >
            <ActionSheetLink href={item.href}>
              <ActionIcon label={item.icon} />
              <span>{item.label}</span>
            </ActionSheetLink>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
