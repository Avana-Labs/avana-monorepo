"use client"

import dynamic from "next/dynamic"
import { ActionLoadingPanel } from "./action-session-loading"

/**
 * The detail pages' Swap tab, loaded when the tab is opened. Imported directly, the Swap page's form rode every detail
 * page's first-load JS (about 200 KiB gzip on Lend, Borrow and Loop market pages).
 */
export const LazySidebarSwapAction = dynamic(
  () => import("./sidebar-swap-action").then((mod) => mod.SidebarSwapAction),
  { ssr: false, loading: () => <ActionLoadingPanel label="Swap" /> },
)
