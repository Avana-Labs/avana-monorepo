"use client"

import * as React from "react"
import { DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

/**
 * The app's one sheet. Below md: a bottom sheet over a dimmed page, rounded top corners, a grey drag handle (drag
 * down or tap the backdrop to close), a spring slide-up and safe-area padding. From md: the same card as a centred
 * pop-up. No title bar and no X: the title is for screen readers only. Content sits 12px in from the edges.
 */
export const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogContent>,
  React.ComponentPropsWithoutRef<typeof DialogContent> & { title: string }
>(({ title, className, children, onOpenAutoFocus, ...props }, ref) => (
  <DialogContent
    ref={ref}
    aria-describedby={undefined}
    // Focus the sheet itself, not its first control: no focus ring on the first tab when it opens.
    onOpenAutoFocus={(event) => {
      onOpenAutoFocus?.(event)
      if (event.defaultPrevented) return
      event.preventDefault()
      ;(event.currentTarget as HTMLElement | null)?.focus()
    }}
    className={cn("flex md:max-h-[min(86dvh,720px)] w-full max-w-[480px] flex-col gap-0 overflow-hidden bg-background p-0", className)}
    {...props}
  >
    <DialogTitle className="sr-only">{title}</DialogTitle>
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3 pt-1 md:pt-3">{children}</div>
  </DialogContent>
))
SheetContent.displayName = "SheetContent"
