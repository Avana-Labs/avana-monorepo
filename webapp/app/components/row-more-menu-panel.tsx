"use client"

import { Fragment, useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ActionIcon } from "@/app/components/action-icon"
import { ArrowUpRight, MoreHorizontal } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

import { PRODUCT_INFO_LINKS, ROW_MORE_TRIGGER, type RowMoreItem, type RowMoreProduct } from "@/app/components/row-more-menu"

/** Aave's row menu (Josue): the page's own surface, a hairline border, a faint shadow; it grows out of the ⋯ button. */
const PANEL =
  "menu-morph z-50 min-w-[200px] overflow-hidden rounded-xl border border-border bg-background p-1 text-foreground shadow-[0_8px_24px_rgba(0,0,0,0.05)] dark:border-white/10"
/** A quiet row: a thin grey icon and a grey name, both darker on a soft fill when pointed at. */
const ITEM =
  "flex min-h-8 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted-foreground outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-foreground [@media(pointer:coarse)]:min-h-10 [&_svg]:size-[15px] [&_svg]:shrink-0"
const DIVIDER = "mx-1 my-1 h-px bg-border dark:bg-white/[0.07]"

function ItemLink({ item }: { item: RowMoreItem }) {
  const body = (
    <>
      <ActionIcon label={item.icon} strokeWidth={1.5} />
      <span className="min-w-0 flex-1">{item.label}</span>
      {item.external ? <ArrowUpRight aria-hidden="true" strokeWidth={1.5} /> : null}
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

/** The Radix half of RowMoreMenu, loaded on first intent so Earn and Borrow don't ship it on first load. */
export function RowMoreMenuPanel({
  items,
  label,
  product = "home",
  className,
  defaultOpen,
}: {
  items: readonly RowMoreItem[]
  label: string
  product?: RowMoreProduct
  className?: string
  defaultOpen?: boolean
}) {
  const { t } = useTranslation()
  // Closed on any navigation: the page keeps its hidden previous route, and its open menu with it.
  const [open, setOpen] = useState(Boolean(defaultOpen))
  const pathname = usePathname()
  const [openedOn] = useState(pathname)
  useEffect(() => {
    if (pathname !== openedOn) setOpen(false)
  }, [pathname, openedOn])
  const actions = items.filter((item) => (item.group ?? "action") === "action")
  const pages = items.filter((item) => item.group === "navigate")
  const sections = [actions, pages].filter((section) => section.length > 0)
  return (
    <DropdownMenuPrimitive.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          data-testid="row-more-menu"
          onClick={(event) => event.stopPropagation()}
          className={cn(ROW_MORE_TRIGGER, className)}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden="true" />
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
          <DropdownMenuPrimitive.Item asChild className={ITEM}>
            <a href={PRODUCT_INFO_LINKS[product]} target="_blank" rel="noopener noreferrer" data-testid="row-more-info">
              <span className="flex-1">{t("More information")}</span>
              <ArrowUpRight aria-hidden="true" strokeWidth={1.5} />
            </a>
          </DropdownMenuPrimitive.Item>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  )
}
