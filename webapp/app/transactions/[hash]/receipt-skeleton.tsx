"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { ActionCard } from "@/app/components/action-page/action-metrics"
import { cn } from "@/lib/utils"

/** A grey bar on a line of text, centred so the line keeps its height. */
function Bar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block h-[1em] rounded-xs align-middle", className)} />
}

/** TransactionReceipt's info row (ActionInfoRow): the label's line and the value's line, stacked on a narrow phone. */
export const RECEIPT_ROW_CLASS =
  "flex items-center justify-between gap-4 px-4 py-3.5 text-[14px] max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1.5"

/** The rows a receipt usually lists: amount, value, Avana's fee and the date. */
const ROW_VALUE_WIDTHS = ["w-24", "w-16", "w-14", "w-32"]

/**
 * A receipt before its transaction is read: TransactionReceipt's card (the status pill, the token icon, the title and
 * the receipt line, the rows and the barcode) with grey bars on each line, so the receipt fills in where it was drawn
 * instead of pushing the buttons under it down by the card's height.
 */
export function ReceiptSkeleton() {
  return (
    <div className="space-y-4" data-testid="receipt-loading" aria-hidden>
      <ActionCard className="overflow-hidden border-t-2 border-t-border">
        <div className="relative px-4 pb-2 pt-4">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 rounded-full border border-transparent px-3 py-1 text-[11px] font-medium">
              <Skeleton className="size-3.5 rounded-full" />
              <span>
                <Bar className="w-16" />
              </span>
            </div>
          </div>

          <div className="flex flex-col items-center py-6 text-center">
            <Skeleton className="size-14 rounded-full" />
            <div className="mt-4 text-[1.25rem] font-medium tracking-[-0.03em]">
              <Bar className="w-44" />
            </div>
            <div className="mt-2 font-data text-[12px] text-muted-foreground">
              <Bar className="w-36" />
            </div>
          </div>

          <div className="divide-y divide-border border-t border-border">
            {ROW_VALUE_WIDTHS.map((width) => (
              <div key={width} className={RECEIPT_ROW_CLASS}>
                <span className="text-[14px]">
                  <Bar className="w-24" />
                </span>
                <span>
                  <Bar className={width} />
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 border-t border-dashed border-border pt-4">
            <Skeleton className="mx-auto h-10 w-56 rounded-xs" />
            <div className="mt-2 text-center font-data text-[12px]">
              <Bar className="w-24" />
            </div>
          </div>
        </div>
      </ActionCard>
    </div>
  )
}
