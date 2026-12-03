"use client"

import Link from "next/link"
import { useMemo, useRef, useState } from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { ActionIcon } from "@/app/components/action-icon"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"
import { HEADER_ACTION_GROUPS, HEADER_ACTION_TILES, type HeaderAction } from "./header-actions"
import { headerEndRect } from "./header-end-anchor"
import { QuickActionsIcon } from "./quick-actions-icon"

/** One action: the Settings panel's row height and padding, its icon then its label. */
export const ACTION_ROW_CLASS =
  "flex min-h-9 items-center gap-2.5 px-3 py-1 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:bg-hover focus-visible:text-foreground [&_svg]:size-4 [&_svg]:shrink-0"

/** A section's label, as the Settings panel's ("Account", "Transactions"). */
export const ACTION_SECTION_LABEL_CLASS = "px-3 pb-1 pt-1 text-[13px] font-medium text-foreground"

function ActionRows({ actions, onPick }: { actions: readonly HeaderAction[]; onPick: () => void }) {
  const { t } = useTranslation()
  return (
    <ul>
      {actions.map((action) => (
        <li key={action.href}>
          <Link href={action.href} prefetch={false} onClick={onPick} className={ACTION_ROW_CLASS}>
            <ActionIcon label={action.icon} />
            <span>{t(action.label)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * Quick actions (H13): the same right-anchored panel as Settings (the header's right edge, its width, square top
 * corners and border, the same open and close) with Notifications' header row: the title and a close button. Deposit
 * and Borrow lead as plain rows, then each product's actions under its label. Escape, a click outside, the close
 * button or a pick closes it; every row opens its existing flow.
 */
export function ActionsMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initialOpen)
  const trigger = useRef<HTMLButtonElement>(null)
  const anchor = useMemo(() => ({ current: { getBoundingClientRect: () => headerEndRect(trigger.current) } }), [])
  const close = () => setOpen(false)

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <PopoverPrimitive.Trigger asChild>
        <IconTrigger ref={trigger} label={t("Quick actions")} data-header-trigger="actions">
          <QuickActionsIcon />
        </IconTrigger>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={ICON_PANEL_OFFSET}
          aria-labelledby="quick-actions-title"
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(HEADER_PANEL_CLASS, "z-50 max-h-[calc(100dvh-88px)] w-[340px] overflow-y-auto p-0 outline-none")}
          data-testid="quick-actions-panel"
        >
          <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-4">
            <h2 id="quick-actions-title" className="text-[16px] font-medium text-foreground">
              {t("Quick actions")}
            </h2>
            <PopoverPrimitive.Close asChild>
              <button
                type="button"
                aria-label={t("Close")}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </PopoverPrimitive.Close>
          </div>
          <div className="divide-y divide-border">
            <section className="py-2 first:pt-1">
              <ActionRows actions={HEADER_ACTION_TILES} onPick={close} />
            </section>
            {HEADER_ACTION_GROUPS.map((group) => (
              <section key={group.label} className="py-2" aria-labelledby={`quick-actions-${group.label}`}>
                <h3 id={`quick-actions-${group.label}`} className={ACTION_SECTION_LABEL_CLASS}>
                  {t(group.label)}
                </h3>
                <ActionRows actions={group.actions} onPick={close} />
              </section>
            ))}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
