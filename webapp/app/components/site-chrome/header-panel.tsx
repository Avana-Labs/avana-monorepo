"use client"

import { type ReactNode } from "react"
import { Dialog as DialogPrimitive, Popover as PopoverPrimitive, Slot } from "radix-ui"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { useHeaderEndAnchor } from "./header-end-anchor"

/**
 * Where a wallet panel opens. The desktop header (1024px and up) has room beside its last control for the panel
 * Settings opens; the phone and tablet header has none, so there the panel covers the screen.
 */
export type HeaderPanelVariant = "popover" | "sheet"

/** The desktop frame: Settings' right-anchored panel, its width and its scrolling. */
const POPOVER_FRAME_CLASS = "z-50 max-h-[calc(100dvh-88px)] w-[340px] overflow-y-auto p-0 outline-none"

/** The phone frame: the whole screen, above the sticky header and the phone menu, inside the safe areas. */
const SHEET_FRAME_CLASS =
  "fixed inset-0 z-[70] overflow-y-auto overscroll-contain bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-foreground outline-none"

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
          <DialogPrimitive.Content
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className={SHEET_FRAME_CLASS}
            data-testid={testId}
          >
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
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
 * A wallet panel's close control: a plain × with a muted icon and no fill. On a phone sheet it has a 40px hit area,
 * as the other phone close buttons; on desktop it is the Notifications panel's 28px ×.
 */
export function HeaderPanelClose({ variant, onClose }: { variant: HeaderPanelVariant; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={t("Close")}
      onClick={onClose}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40",
        variant === "sheet" ? "size-10" : "size-7",
      )}
    >
      <X aria-hidden className={variant === "sheet" ? "size-5" : "size-4"} />
    </button>
  )
}
