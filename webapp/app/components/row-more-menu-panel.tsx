"use client"

import { Fragment, useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ActionIcon } from "@/app/components/action-icon"
import { ArrowUpRight, MoreHorizontal } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitLine } from "@/app/lib/ui/fit-line"
import { ROW_MENU_DIVIDER, ROW_MENU_ITEM, ROW_MENU_PANEL } from "@/app/lib/ui/row-menu"

import { PRODUCT_INFO_LINKS, rowMoreTriggerClass, type RowMoreItem, type RowMoreProduct } from "@/app/components/row-more-menu"

function ItemLink({ item }: { item: RowMoreItem }) {
  const body = (
    <>
      <ActionIcon label={item.icon} strokeWidth={1.5} />
      <span className="min-w-0 flex-1">{item.label}</span>
      {item.external ? <ArrowUpRight aria-hidden="true" strokeWidth={1.5} /> : null}
    </>
  )
  return (
    <DropdownMenuPrimitive.Item asChild className={ROW_MENU_ITEM}>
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

export function RowMoreMenuPanel({
  items,
  label,
  product = "home",
  className,
  text,
  defaultOpen,
}: {
  items: readonly RowMoreItem[]
  label: string
  product?: RowMoreProduct
  className?: string
  text?: string
  defaultOpen?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(Boolean(defaultOpen))
  const pathname = usePathname()
  const [openedOn] = useState(pathname)
  const trigger = useRef<HTMLButtonElement>(null)
  const leftOutside = useRef(false)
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
          ref={trigger}
          type="button"
          aria-label={label}
          data-testid="row-more-menu"
          onClick={(event) => event.stopPropagation()}
          className={rowMoreTriggerClass(text, className)}
        >
          <MoreHorizontal className={text ? "size-3.5" : "size-4"} strokeWidth={1.5} aria-hidden="true" />
          {text ? <FitLine className="min-w-0">{text}</FitLine> : null}
        </button>
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          // Focus goes back to the button without scrolling the page to it; a click elsewhere keeps its own focus.
          onInteractOutside={() => {
            leftOutside.current = true
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!leftOutside.current) trigger.current?.focus({ preventScroll: true })
            leftOutside.current = false
          }}
          onClick={(event) => event.stopPropagation()}
          className={ROW_MENU_PANEL}
        >
          {sections.map((section, index) => (
            <Fragment key={index}>
              {index > 0 ? <DropdownMenuPrimitive.Separator className={ROW_MENU_DIVIDER} /> : null}
              {section.map((item) => (
                <ItemLink key={`${item.icon}:${item.href}`} item={item} />
              ))}
            </Fragment>
          ))}
          <DropdownMenuPrimitive.Separator className={ROW_MENU_DIVIDER} />
          <DropdownMenuPrimitive.Item asChild className={ROW_MENU_ITEM}>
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
