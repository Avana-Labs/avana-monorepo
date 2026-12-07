"use client"

import Link from "next/link"
import { ActionIcon } from "@/app/components/action-icon"
import { ChevronRight } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { PhoneAction } from "./phone-action-pair"

/** A row of the sheet: the action's icon and name, a chevron at the end; at least 52px tall for a thumb. */
const ROW_CLASS =
  "flex min-h-[52px] w-full items-center gap-3 rounded-radius-md px-3 text-left text-[15px] text-foreground transition-colors hover:bg-hover [&_svg]:size-5"

/**
 * The phone bar's Manage sheet (C23): the page's other actions as rows, in the app's bottom sheet. A link row goes to
 * its action page; a button row closes the sheet and then opens what it opens on this page (the pool's Increase).
 */
export function ManageSheet({
  open,
  onOpenChange,
  title,
  actions,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  actions: readonly PhoneAction[]
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The title names the sheet; its rows describe themselves, so no description (Radix: aria-describedby off). */}
      <DialogContent className="gap-2 pt-8 sm:max-w-[420px]" aria-describedby={undefined}>
        <DialogTitle className="px-3 text-[17px] font-normal">{title}</DialogTitle>
        <ul className="grid gap-1" data-testid="manage-sheet-actions">
          {actions.map((action) => {
            const content = (
              <>
                <ActionIcon label={action.label} className="text-muted-foreground" />
                <span className="flex-1">{t(action.label)}</span>
                <ChevronRight aria-hidden="true" className="text-muted-foreground" />
              </>
            )
            return (
              <li key={action.key}>
                {action.href ? (
                  <Link href={action.href} className={ROW_CLASS} onClick={() => onOpenChange(false)}>
                    {content}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={ROW_CLASS}
                    onClick={() => {
                      onOpenChange(false)
                      action.onSelect?.()
                    }}
                  >
                    {content}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
