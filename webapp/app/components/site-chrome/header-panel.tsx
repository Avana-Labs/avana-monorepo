"use client"

import { useLayoutEffect, useRef, type ReactNode } from "react"
import { Dialog as DialogPrimitive, Popover as PopoverPrimitive, Slot } from "radix-ui"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { SheetHandle, useSheetDrag } from "@/components/ui/sheet-drag"
import { OVERLAY_SCRIM_CLASS } from "@/app/components/card-surface-tokens"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { useHeaderEndAnchor } from "./header-end-anchor"
import { useOneOverlay } from "./one-overlay"
import { focusPanelOnOpen, usePanelDismiss, type PanelControl } from "./use-deferred-panel"

export type HeaderPanelVariant = "popover" | "sheet"

/** The desktop side panel, as Notifications and the globe draw theirs: full height at the window's end, under the header. */
const SIDE_PANEL_CLASS =
  "fixed bottom-8 end-0 top-12 z-40 w-[380px] max-w-[100vw] overflow-y-auto border-s border-border bg-background outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 rtl:data-[state=open]:slide-in-from-left-4 data-[state=open]:fade-in-0"

const POPOVER_FRAME_CLASS = "z-50 max-h-[calc(100dvh-88px)] w-[340px] overflow-y-auto p-0 outline-none"

/** The phone frame: the phone menu's bottom sheet (rounded top, grab handle, at most 86% of the screen), above the sticky header and the phone menu. */
// `app-sheet-framed`: the sheet never scrolls itself, its body does, below the grabber (globals.css).
const SHEET_FRAME_CLASS = "app-sheet app-sheet-framed fixed inset-x-0 bottom-0 z-[70] px-3 text-foreground outline-none"

const SHEET_SCRIM_CLASS = cn("app-sheet-scrim fixed inset-0 z-[70]", OVERLAY_SCRIM_CLASS)

/** A header panel around its `trigger`, or, with `control`, opened by a button the header itself keeps mounted. */
export function HeaderPanel({
  variant,
  open,
  onOpenChange,
  trigger,
  control,
  title,
  labelledBy,
  testId,
  restMax,
  view,
  children,
}: {
  variant: HeaderPanelVariant
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger?: ReactNode
  control?: PanelControl
  title: string
  labelledBy: string
  testId: string
  restMax?: string
  view?: string
  children: ReactNode
}) {
  const { trigger: anchorTrigger, anchor, contentProps } = useHeaderEndAnchor(control?.triggerRef)
  const sheet = useSheetDrag(() => onOpenChange(false), { restMax, view })
  const ownSheetTrigger = useRef<HTMLButtonElement | null>(null)
  const sheetBody = useRef<HTMLDivElement | null>(null)
  // Another view (the "⋯" sheet's Language list) opens at its top: the body is the same element, and kept the last view's scroll.
  useLayoutEffect(() => {
    if (sheetBody.current) sheetBody.current.scrollTop = 0
  }, [view])
  const sheetTrigger = control?.triggerRef ?? ownSheetTrigger

  const closeNow = () => onOpenChange(false)
  const ownOverlay = useOneOverlay(!control && open, closeNow)
  const overlay = control?.overlay ?? ownOverlay
  const instantProps = overlay.instantProps

  if (variant === "sheet") {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        {control ? null : (
          <DialogPrimitive.Trigger asChild ref={ownSheetTrigger}>
            {trigger}
          </DialogPrimitive.Trigger>
        )}
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className={SHEET_SCRIM_CLASS} data-testid={`${testId}-scrim`} {...instantProps} />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            data-header-sheet=""
            {...instantProps}
            onOpenAutoFocus={focusPanelOnOpen}
            onCloseAutoFocus={(event) => {
              overlay.onCloseAutoFocus(event)
              if (event.defaultPrevented) return
              event.preventDefault()
              sheetTrigger.current?.focus()
            }}
            onPointerDownOutside={(event) => {
              const target = event.target
              if (!(target instanceof Element) || !target.closest("[data-site-header]")) return
              event.preventDefault()
              if (sheetTrigger.current?.contains(target)) return
              closeNow()
            }}
            ref={(node) => {
              sheet.sheetRef.current = node
            }}
            className={cn(SHEET_FRAME_CLASS, sheet.dragging && "app-sheet-dragging")}
            style={sheet.style}
            data-testid={testId}
          >
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            <SheetHandle className="absolute inset-x-0 top-0" {...sheet.handleProps} />
            <div ref={sheetBody} className="app-sheet-body">
              {children}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    )
  }

  if (control)
    return (
      <SidePanel control={control} open={open} onOpenChange={onOpenChange} title={title} labelledBy={labelledBy} testId={testId}>
        {children}
      </SidePanel>
    )

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      {control ? null : (
        <Slot.Root
          ref={anchorTrigger}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-state={open ? "open" : "closed"}
          onClick={() => onOpenChange(!open)}
        >
          {trigger}
        </Slot.Root>
      )}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={ICON_PANEL_OFFSET}
          aria-labelledby={labelledBy}
          onOpenAutoFocus={focusPanelOnOpen}
          {...contentProps}
          {...instantProps}
          className={cn(HEADER_PANEL_CLASS, POPOVER_FRAME_CLASS)}
          data-testid={testId}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

function SidePanel({
  control,
  open,
  onOpenChange,
  title,
  labelledBy,
  testId,
  children,
}: {
  control: PanelControl
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  labelledBy: string
  testId: string
  children: ReactNode
}) {
  const dismiss = usePanelDismiss(control)
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          aria-labelledby={labelledBy}
          onOpenAutoFocus={focusPanelOnOpen}
          {...dismiss}
          {...control.overlay.instantProps}
          className={SIDE_PANEL_CLASS}
          data-testid={testId}
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** A wallet panel's close control: a plain × with no fill. On a phone sheet it is a 44px hit area with a 24px × in the foreground color (the 20px muted × read too small); on desktop it is the Notifications panel's 28px ×. */
export function HeaderPanelClose({ variant, onClose }: { variant: HeaderPanelVariant; onClose: () => void }) {
  const { t } = useTranslation()
  if (variant === "sheet") return null
  return (
    <button
      type="button"
      aria-label={t("Close")}
      onClick={onClose}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      <X aria-hidden className="size-4" />
    </button>
  )
}
