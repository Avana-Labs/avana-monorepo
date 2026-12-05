"use client"

import { preloadedComponent } from "@/app/components/preloaded-component"
import { ActionLoadingPanel } from "./action-session-loading"

/**
 * The detail pages' Swap tab. Imported directly, the Swap page's form rode every detail page's first-load JS (about
 * 200 KiB gzip on Lend, Borrow and Loop market pages); loaded on the tab's click, it showed a one-card stand-in that
 * jumped to the two-card form. It now downloads once the page is idle, and the tab opens on the form itself.
 */
export const LazySidebarSwapAction = preloadedComponent(
  () => import("./sidebar-swap-action").then((mod) => mod.SidebarSwapAction),
  () => <ActionLoadingPanel label="Swap" />,
)
