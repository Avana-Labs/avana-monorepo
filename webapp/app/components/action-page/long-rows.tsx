"use client"

import { Children, isValidElement, useId, useState, type ReactNode } from "react"
import { ChevronDown } from "@/app/components/icons"
import { useRoomForRows } from "@/app/components/action-page/use-fits-screen"
import { foldLongList, longListSteps } from "@/app/lib/action-system/summary-visibility"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * A review's or a receipt's rows, one line between them: a long list folds under "Show more" (Josue, 24 Dec), and on a
 * phone it shows only what fits above the buttons at the bottom of the screen (`useRoomForRows`). `keep` names the keys
 * that stay longest (the health factor and the costs), the first named last to go; the rest show in order while there is room.
 */
export function LongRows({ children, keep }: { children: ReactNode; keep: readonly string[] }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const rows = Children.toArray(children).flatMap((child) =>
    // Children.toArray prefixes a given key with ".$".
    isValidElement(child) ? [{ id: String(child.key).replace(/^\.\$/, ""), node: child }] : [],
  )
  const { ref, step } = useRoomForRows<HTMLDivElement>(rows.map((row) => row.id).join("|"), {
    maxStep: longListSteps(rows, keep),
    pinnedMaxStep: longListSteps(rows, keep, true),
    paused: open,
  })
  const { shown, folded } = foldLongList(rows, keep, step)
  return (
    <div ref={ref}>
      <div id={listId} className="divide-y divide-border">
        {(open ? rows : shown).map((row) => row.node)}
      </div>
      {folded ? (
        <button
          type="button"
          className="flex w-full items-center justify-center gap-1 border-t border-border px-4 py-2 text-[13px] leading-5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((current) => !current)}
          data-testid="action-summary-more-toggle"
        >
          {open ? t("Show less") : t("Show more")}
          <ChevronDown className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")} aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
