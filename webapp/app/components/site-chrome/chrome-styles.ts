/** Shared classes of the desktop header, its panels and the footer. */

/** A header icon button: gray, a gray box on hover, the brand colour while its panel is open (`data-state=open`). */
export const HEADER_ICON_BUTTON_CLASS =
  "relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:bg-hover data-[state=open]:text-brand [-webkit-tap-highlight-color:transparent]"

/**
 * A header panel: hangs straight off the header's bottom line with square top corners, a thin border, no shadow
 * and no blur. Merged over the dropdown primitive's own classes.
 */
export const HEADER_PANEL_CLASS =
  "rounded-none rounded-b-lg border border-t-0 border-border bg-background p-1 text-foreground shadow-none backdrop-blur-none data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100"

/** One row of a header panel. */
export const HEADER_PANEL_ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[14px] text-foreground outline-none data-[highlighted]:bg-hover focus:bg-hover [&_svg]:size-4"

/** Distance from an icon button (32px, centred in the 48px header) to the header's bottom line. */
export const ICON_PANEL_OFFSET = 9

/** The full-height dividers beside the network picker. */
export const HEADER_DIVIDER_CLASS = "h-full w-px shrink-0 bg-muted-foreground/45"
