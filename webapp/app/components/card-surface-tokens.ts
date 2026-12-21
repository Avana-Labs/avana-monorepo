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

/** A tile that opens something: the hover wash in light, and in dark (where the tile's fill outranks it) a step lighter. */
export const PANEL_TILE_HOVER_CLASS = "hover:bg-hover dark:hover:bg-surface-hover"

/**
 * The single scrim behind every popup and full-screen overlay (dialogs, the desktop mega-menu,
 * mobile sheets). A light tint and a slight blur keep the page readable behind the popup.
 */
export const OVERLAY_SCRIM_CLASS = "bg-black/15 backdrop-blur-[2px]"
