"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"

import { cn } from "@/lib/utils"
import { OVERLAY_SCRIM_CLASS } from "@/app/components/card-surface-tokens"
import { SheetHandle, useSheetDrag } from "@/components/ui/sheet-drag"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

// Tint and blur come from the shared OVERLAY_SCRIM_CLASS so every backdrop stays consistent.
const overlayClassName = `app-sheet-scrim fixed inset-0 z-50 ${OVERLAY_SCRIM_CLASS} data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0`

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay ref={ref} className={cn(overlayClassName, className)} {...props} />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  hideMobileHandle?: boolean
}

const DialogContent = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>, DialogContentProps>(
  ({ className, children, hideMobileHandle = false, style, onOpenAutoFocus, ...props }, ref) => {
    const closeButtonRef = React.useRef<HTMLButtonElement | null>(null)
    const sheet = useSheetDrag(() => closeButtonRef.current?.click())
    const composedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        sheet.sheetRef.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) ref.current = node
      },
      [ref, sheet.sheetRef],
    )

    return (
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          ref={composedRef}
          className={cn(
            "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border-0 bg-card shadow-elev-2 outline-none duration-200 md:rounded-radius-lg md:data-[state=closed]:animate-out md:data-[state=closed]:fade-out-0 md:data-[state=open]:animate-in md:data-[state=open]:fade-in-0 md:data-[state=closed]:zoom-out-95 md:data-[state=open]:zoom-in-95 md:data-[state=closed]:slide-out-to-left-1/2 md:data-[state=closed]:slide-out-to-top-[48%] md:data-[state=open]:slide-in-from-left-1/2 md:data-[state=open]:slide-in-from-top-[48%]",
            // A dialog that sets its own p-0 lays out edge to edge on every size: md:p-5 used to survive it on desktop.
            !/(^|\s)p-0(\s|$)/.test(className ?? "") && "p-3 md:p-5",
            // Below md: the app's one bottom sheet (globals.css `.app-sheet`). It opens at 60% of the screen at most; the
            // grabber drags it up to the full screen and back (Josue, 23 Dec, replacing S7-117's 60% cap).
            "app-sheet",
            sheet.dragging && "app-sheet-dragging",
            className,
          )}
          style={{ ...style, ...sheet.style }}
          // On a touch screen nothing takes the caret as a pop-up opens: focusing its first field raised the keyboard
          // and pushed the sheet up (Josue, 23 Dec). The pop-up itself takes focus; a field waits for the visitor's tap.
          onOpenAutoFocus={(event) => {
            onOpenAutoFocus?.(event)
            if (event.defaultPrevented || canFocusTypingOnOpen()) return
            event.preventDefault()
            ;(event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
          }}
          {...props}
        >
          {!hideMobileHandle ? <SheetHandle className="absolute inset-x-0 top-0 z-10" {...sheet.handleProps} /> : null}
          {children}
          <DialogPrimitive.Close ref={closeButtonRef} className="pointer-events-none absolute opacity-0" aria-hidden="true" tabIndex={-1}>
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPortal>
    )
  },
)
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-left", className)} {...props} />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-[14px] leading-none tracking-tight text-foreground", className)}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-[12px] text-muted-foreground", className)} {...props} />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription }
