/** Shared classes of the desktop header, its panels and the footer. */

/**
 * A header icon button: a grey icon with no box behind it, ever. Hover, keyboard focus (with its ring) and an open
 * panel (`data-state=open` / `aria-expanded`) turn the icon Avana cyan. On hover the icon also moves for 200ms:
 * it grows a little, the bell wiggles, the gear turns (the theme button's sun turns, see ThemeToggleButton; the
 * Quick actions grid fills square by square instead of growing, see QuickActionsIcon, which reads `group/hicon`).
 * Motion is `motion-safe:` only, so with reduced motion the colour change is all that happens.
 */
export const HEADER_ICON_BUTTON_CLASS =
  "group/hicon relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors duration-200 ease-out hover:text-brand focus-visible:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 aria-expanded:text-brand data-[state=open]:text-brand [-webkit-tap-highlight-color:transparent] [&_svg]:transition-transform [&_svg]:duration-200 [&_svg]:ease-out motion-safe:[&_svg]:hover:scale-[1.08] motion-safe:[&_svg]:hover:data-[header-trigger=notifications]:origin-top motion-safe:[&_svg]:hover:data-[header-trigger=notifications]:animate-icon-wiggle motion-safe:[&_svg]:hover:data-[header-trigger=settings]:rotate-[60deg] motion-safe:[&_svg]:hover:data-[header-trigger=actions]:scale-100"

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
