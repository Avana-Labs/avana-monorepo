"use client"

import { type ReactNode } from "react"
import { Dialog as DialogPrimitive, Popover as PopoverPrimitive, Slot } from "radix-ui"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { OVERLAY_SCRIM_CLASS } from "@/app/components/card-surface-tokens"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { useHeaderEndAnchor } from "./header-end-anchor"

/**
 * Where a wallet panel opens. The desktop header (1024px and up) has room beside its last control for the panel
 * Settings opens; the phone and tablet header has none, so there the panel rises from the bottom as a sheet, as the
 * phone menu's Settings, Language, Currency and Notifications sheets do (C46, Josue 7 Dec 2026: not a full page).
 */
export type HeaderPanelVariant = "popover" | "sheet"

/** The desktop frame: Settings' right-anchored panel, its width and its scrolling. */
const POPOVER_FRAME_CLASS = "z-50 max-h-[calc(100dvh-88px)] w-[340px] overflow-y-auto p-0 outline-none"

/**
 * The phone frame: the phone menu's bottom sheet (rounded top, grab handle, at most 86% of the screen), above the
 * sticky header and the phone menu. `header-sheet` (globals.css) slides it up on open and down on close.
 */
const SHEET_FRAME_CLASS =
  "header-sheet fixed inset-x-0 bottom-0 z-[70] max-h-[min(86dvh,calc(100dvh-2.75rem))] overflow-y-auto overscroll-contain rounded-t-[1.75rem] border border-b-0 border-border bg-background pb-[env(safe-area-inset-bottom)] text-foreground shadow-[0_-24px_64px_rgba(15,23,42,0.18)] outline-none"

/** The dimmed page behind the sheet; a tap on it closes the sheet. */
const SHEET_SCRIM_CLASS = cn("header-sheet-scrim fixed inset-0 z-[70]", OVERLAY_SCRIM_CLASS)

/**
 * A wallet panel (Connect a wallet, the account panel; H15) around its trigger, the header's wallet control. Escape,
 * a click outside (on desktop) and the panel's own close control close it.
 */
export function HeaderPanel({
  variant,
  open,
  onOpenChange,
  trigger,
  title,
  labelledBy,
  testId,
  children,
}: {
  variant: HeaderPanelVariant
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: ReactNode
  /** The sheet's dialog title, read by screen readers (the panel shows its own heading). */
  title: string
  /** The id of the heading that names the desktop panel. */
  labelledBy: string
  testId: string
  children: ReactNode
}) {
  const { trigger: anchorTrigger, anchor, contentProps } = useHeaderEndAnchor()

  if (variant === "sheet") {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className={SHEET_SCRIM_CLASS} data-testid={`${testId}-scrim`} />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className={SHEET_FRAME_CLASS}
            data-testid={testId}
          >
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            {/* The sheet's grab handle, as on the phone menu's sheets. */}
            <div aria-hidden className="flex justify-center pb-1 pt-3">
              <div className="h-1.5 w-[4.5rem] rounded-full bg-foreground/35" />
            </div>
            {children}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    )
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <Slot.Root
        ref={anchorTrigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-state={open ? "open" : "closed"}
        onClick={() => onOpenChange(!open)}
      >
        {trigger}
      </Slot.Root>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={ICON_PANEL_OFFSET}
          aria-labelledby={labelledBy}
          onOpenAutoFocus={(event) => event.preventDefault()}
          {...contentProps}
          className={cn(HEADER_PANEL_CLASS, POPOVER_FRAME_CLASS)}
          data-testid={testId}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

/**
 * A wallet panel's close control: a plain × with no fill. On a phone sheet it is a 44px hit area with a 24px × in the
 * foreground color (Josue 7 Dec 2026: the 20px muted × read too small); on desktop it is the Notifications panel's 28px ×.
 */
export function HeaderPanelClose({ variant, onClose }: { variant: HeaderPanelVariant; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={t("Close")}
      onClick={onClose}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40",
        variant === "sheet" ? "size-11 text-foreground" : "size-7 text-muted-foreground",
      )}
    >
      <X aria-hidden className={variant === "sheet" ? "size-6" : "size-4"} />
    </button>
  )
}
