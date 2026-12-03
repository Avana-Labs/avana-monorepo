/** The flat card surface, on the one card corner (`rounded-radius-card`, B1). */
export const DASHBOARD_SNAPSHOT_SURFACE_CLASS = "rounded-radius-card border-0 bg-card shadow-none"
export const HIGHLIGHT_CARD_CLASS = `relative block shrink-0 overflow-hidden text-left ${DASHBOARD_SNAPSHOT_SURFACE_CLASS}`

/**
 * The single scrim behind every popup and full-screen overlay (dialogs, the desktop mega-menu,
 * mobile sheets). A light tint and a slight blur keep the page readable behind the popup.
 */
export const OVERLAY_SCRIM_CLASS = "bg-black/15 backdrop-blur-[2px]"
