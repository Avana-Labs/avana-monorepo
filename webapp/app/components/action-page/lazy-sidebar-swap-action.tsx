"use client"

import { preloadedComponent } from "@/app/components/preloaded-component"
import { ActionLoadingPanel } from "./action-session-loading"

export const LazySidebarSwapAction = preloadedComponent(
  () => import("./sidebar-swap-action").then((mod) => mod.SidebarSwapAction),
  () => <ActionLoadingPanel label="Swap" />,
)
