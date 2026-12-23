/** The flat card surface, on the one card corner (`rounded-radius-card`, B1). */
export const DASHBOARD_SNAPSHOT_SURFACE_CLASS = "rounded-radius-card border-0 bg-card shadow-none"
export const HIGHLIGHT_CARD_CLASS = `relative block shrink-0 overflow-hidden text-left ${DASHBOARD_SNAPSHOT_SURFACE_CLASS}`

/**
 * Portfolio's gray panels (21 Dec, Josue: For you, Hot markets and Activity each in their own gray card): the card fill
 * at a 16px corner, 14px in. What sits in one is a tile.
 */
export const PANEL_SURFACE_CLASS = "rounded-radius-lg bg-card p-3.5"

/** A tile in a gray panel: the page's white in light, one step above the panel in dark. */
export const PANEL_TILE_CLASS = "bg-background dark:bg-surface-raised"

/**
 * The big full-width round link that ends a header panel (Josue, 23 Dec): View portfolio in the phone "⋯" sheet, View
 * activity in the wallet's panel. One class so the two stay the same.
 */
export const PANEL_END_LINK_CLASS =
  "inline-flex h-10 w-full items-center justify-center rounded-full border border-border text-[14px] font-medium text-foreground transition-colors hover:bg-hover"

/** The thin line between a header panel's groups (the phone "⋯" sheet, the wallet's panel). */
export const PANEL_SEPARATOR_CLASS = "my-2 border-t border-border"

/**
 * The single scrim behind every popup and full-screen overlay (dialogs, the desktop mega-menu,
 * mobile sheets). A light tint and a slight blur keep the page readable behind the popup.
 */
export const OVERLAY_SCRIM_CLASS = "bg-black/15 backdrop-blur-[2px]"
