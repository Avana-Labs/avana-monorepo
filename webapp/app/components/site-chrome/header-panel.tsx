"use client"

import { useRef, type ReactNode } from "react"
import { Dialog as DialogPrimitive, Popover as PopoverPrimitive, Slot } from "radix-ui"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { SheetHandle, useSheetDrag } from "@/components/ui/sheet-drag"
import { OVERLAY_SCRIM_CLASS } from "@/app/components/card-surface-tokens"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { useHeaderEndAnchor } from "./header-end-anchor"
import { useOneOverlay } from "./one-overlay"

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
// `app-sheet-framed`: the sheet never scrolls itself, its body does, below the grabber (globals.css).
const SHEET_FRAME_CLASS = "app-sheet app-sheet-framed fixed inset-x-0 bottom-0 z-[70] px-3 text-foreground outline-none"

/** The dimmed page behind the sheet; a tap on it closes the sheet. */
const SHEET_SCRIM_CLASS = cn("app-sheet-scrim fixed inset-0 z-[70]", OVERLAY_SCRIM_CLASS)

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
  restMax,
  view,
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
  /** A phone sheet's height cap at rest, over the 60% every sheet has (the "⋯" sheet is taller). */
  restMax?: string
  /**
   * The view the sheet shows, for a sheet with views inside it (the "⋯" sheet's Theme list): a change eases the sheet
   * to the new view's height. Nothing else eases it, so it opens and closes in one motion at its final size.
   */
  view?: string
  children: ReactNode
}) {
  const { trigger: anchorTrigger, anchor, contentProps } = useHeaderEndAnchor()
  const sheet = useSheetDrag(() => onOpenChange(false), { restMax, view })
  const sheetTrigger = useRef<HTMLButtonElement | null>(null)

  // Another popup opening hides this one in the same frame (globals.css `[data-instant-close]`), and focus stays on the
  // new one's trigger.
  const closeNow = () => onOpenChange(false)
  const overlay = useOneOverlay(open, closeNow)
  const instantProps = overlay.instantProps

  if (variant === "sheet") {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Trigger asChild ref={sheetTrigger}>
          {trigger}
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className={SHEET_SCRIM_CLASS} data-testid={`${testId}-scrim`} {...instantProps} />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            data-header-sheet=""
            {...instantProps}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={overlay.onCloseAutoFocus}
            // The phone header stays live above the sheet (globals.css): a press there closes the sheet at once and goes
            // on to its control, so Search or the menu opens in its place. The wallet chip closes it with its own tap.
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
            <div className="app-sheet-body">{children}</div>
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

/**
 * A wallet panel's close control: a plain × with no fill. On a phone sheet it is a 44px hit area with a 24px × in the
 * foreground color (Josue 7 Dec 2026: the 20px muted × read too small); on desktop it is the Notifications panel's 28px ×.
 */
export function HeaderPanelClose({ variant, onClose }: { variant: HeaderPanelVariant; onClose: () => void }) {
  const { t } = useTranslation()
  // Phone sheets have no X: the grabber (drag down) and the backdrop close them.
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
