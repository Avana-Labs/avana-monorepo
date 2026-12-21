"use client"

import { Fragment } from "react"
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ActionIcon } from "@/app/components/action-icon"
import { BookOpen, ChevronRight, MoreHorizontal } from "@/app/components/icons"
import { SITE_LINKS } from "@/app/components/site-chrome/site-links"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/** One entry of a row's "more" menu: its translated label, its icon's name in ActionIcon, its page. */
export type RowMoreItem = {
  label: string
  icon: string
  href: string
  /**
   * Its group, in Aave's order: pages (View details, Swap, See all markets) first, then the row's actions, and "info"
   * entries (About) go in the closing "More information ›" submenu beside the Docs link.
   */
  group?: "navigate" | "action" | "info"
  /** A page off Avana (the pool on its venue): opens in a new tab. */
  external?: boolean
}

/** Aave's menu panel: an opaque surface one step above the page, a hairline border, no fade. */
const PANEL =
  "z-50 w-[248px] overflow-hidden rounded-[10px] border border-border bg-popover p-1 text-popover-foreground shadow-elev-2"
/** Aave's menu row: 42px, the icon 10px before the label, a full-row hover fill. */
const ITEM =
  "flex h-[42px] cursor-pointer select-none items-center gap-2.5 rounded-md px-3 text-[14px] font-medium text-foreground outline-none data-[highlighted]:bg-surface-hover [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
const DIVIDER = "-mx-1 my-1 h-px bg-border"

function ItemLink({ item }: { item: RowMoreItem }) {
  const body = (
    <>
      <ActionIcon label={item.icon} />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
    </>
  )
  return (
    <DropdownMenuPrimitive.Item asChild className={ITEM}>
      {item.external ? (
        <a href={item.href} target="_blank" rel="noopener noreferrer">
          {body}
        </a>
      ) : (
        <ActionSheetLink href={item.href}>{body}</ActionSheetLink>
      )}
    </DropdownMenuPrimitive.Item>
  )
}

/**
 * A list row's other actions, as Aave's rows: a "⋯" button beside the row's main button, opening a menu of its pages
 * (View details, Swap, See all markets), then its actions, then "More information ›" (About, Docs). The one pattern on
 * Earn, Borrow, Loop and Portfolio, at every width. Portalled (never cut by the table); Radix gives it Escape, outside
 * click and arrow keys.
 */
export function RowMoreMenu({
  items,
  label,
  className,
}: {
  items: readonly RowMoreItem[]
  /** The button's name for screen readers. */
  label: string
  className?: string
}) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  const pages = items.filter((item) => item.group === "navigate")
  const actions = items.filter((item) => (item.group ?? "action") === "action")
  const info = items.filter((item) => item.group === "info")
  const sections = [pages, actions].filter((section) => section.length > 0)
  return (
    <DropdownMenuPrimitive.Root modal={false}>
      <DropdownMenuPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          data-testid="row-more-menu"
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "ml-1 grid size-8 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-surface-hover",
            className,
          )}
        >
          <MoreHorizontal className="size-5" strokeWidth={2.25} aria-hidden="true" />
        </button>
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          onClick={(event) => event.stopPropagation()}
          className={PANEL}
        >
          {sections.map((section, index) => (
            <Fragment key={index}>
              {index > 0 ? <DropdownMenuPrimitive.Separator className={DIVIDER} /> : null}
              {section.map((item) => (
                <ItemLink key={`${item.icon}:${item.href}`} item={item} />
              ))}
            </Fragment>
          ))}
          <DropdownMenuPrimitive.Separator className={DIVIDER} />
          <DropdownMenuPrimitive.Sub>
            <DropdownMenuPrimitive.SubTrigger className={ITEM}>
              <ActionIcon label="about" />
              <span className="flex-1">{t("More information")}</span>
              <ChevronRight aria-hidden="true" />
            </DropdownMenuPrimitive.SubTrigger>
            <DropdownMenuPrimitive.Portal>
              <DropdownMenuPrimitive.SubContent sideOffset={6} collisionPadding={12} className={cn(PANEL, "w-[208px]")}>
                {info.map((item) => (
                  <ItemLink key={`${item.icon}:${item.href}`} item={item} />
                ))}
                <DropdownMenuPrimitive.Item asChild className={ITEM}>
                  <a href={SITE_LINKS.docs} target="_blank" rel="noopener noreferrer">
                    <BookOpen aria-hidden="true" />
                    <span className="flex-1">{t("Docs")}</span>
                  </a>
                </DropdownMenuPrimitive.Item>
              </DropdownMenuPrimitive.SubContent>
            </DropdownMenuPrimitive.Portal>
          </DropdownMenuPrimitive.Sub>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  )
}
