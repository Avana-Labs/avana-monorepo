"use client"

import type { ReactNode } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

/** The phone's asset list in a sheet. Its own module, so the dialog code loads off the first paint (action-amount-card). */
export function AssetMenuSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 p-0 pt-2 sm:max-w-[380px]">
        <DialogHeader className="px-4 pb-2 pt-3 text-left space-y-0">
          <DialogTitle className="text-[13px] font-medium">{title}</DialogTitle>
        </DialogHeader>
        <div
          role="listbox"
          aria-label={title}
          className="max-h-[60dvh] overflow-y-auto px-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        >
          {children}
        </div>
      </DialogContent>
    </Dialog>
  )
}
