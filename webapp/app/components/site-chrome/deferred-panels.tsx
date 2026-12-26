"use client"

import { useEffect } from "react"
import type { Address } from "viem"
import { Bell, GlobeOutline, Settings } from "@/app/components/icons"
import { whenPageIdle } from "@/app/components/deferred-render"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { chainIds } from "@/app/lib/chains"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useAppSettings } from "@/app/lib/settings/app-settings"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"
import { IconTrigger } from "./chrome-triggers"
import { UnreadNotificationsSource, markNotificationsSeen, useUnreadNotifications } from "./unread-notifications"
import { useDeferredPanel } from "./use-deferred-panel"

const nothing = () => null
const Language = preloadedComponent(() => import("./language-menu").then((mod) => mod.LanguageMenu), nothing)
const SettingsPanel = preloadedComponent(() => import("./settings-menu").then((mod) => mod.SettingsMenu), nothing)
const Notifications = preloadedComponent(
  () => import("./notifications-drawer").then((mod) => mod.NotificationsDrawer),
  nothing,
)

export function DeferredLanguageMenu() {
  const { t } = useTranslation()
  const panel = useDeferredPanel(Language)
  return (
    <span className="relative inline-flex shrink-0">
      <IconTrigger
        label={t("Language")}
        {...panel.triggerProps}
        aria-haspopup="menu"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return
          event.preventDefault()
          panel.control.onOpenChange(true)
        }}
      >
        <GlobeOutline className="size-[18px]" />
      </IconTrigger>
      {panel.used ? <Language control={panel.control} /> : null}
    </span>
  )
}

/** How long after the page's load the idle read of the router approvals may wait at most. */
const APPROVALS_IDLE_TIMEOUT_MS = 4000

/** Reads the signed-in wallet's router approvals once the page is idle, while Settings lists them (One approval per token off), so the list is there when Settings opens. */
function useIdleRouterApprovals() {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const { oneApprovalPerToken } = useAppSettings()
  const chainId = chainIds()[useActiveChainKey()]
  const wallet = isSignedIn && !oneApprovalPerToken ? (authedWallet as Address | null) : null
  useEffect(() => {
    if (!wallet) return
    return whenPageIdle(() => {
      void import("@/app/lib/routers/router-approvals-cache")
        .then((cache) => cache.loadRouterApprovals(wallet, chainId))
        .catch(() => undefined)
    }, APPROVALS_IDLE_TIMEOUT_MS)
  }, [chainId, wallet])
}

export function DeferredSettingsMenu() {
  const { t } = useTranslation()
  const panel = useDeferredPanel(SettingsPanel)
  useIdleRouterApprovals()
  return (
    <>
      <IconTrigger label={t("Settings")} data-header-trigger="settings" {...panel.triggerProps}>
        <Settings className="size-[18px]" />
      </IconTrigger>
      {panel.used ? <SettingsPanel control={panel.control} /> : null}
    </>
  )
}

/** The bell: an unread dot when the signed-in wallet has unread notifications. */
export function NotificationsButton() {
  const { t } = useTranslation()
  const unread = useUnreadNotifications()
  const panel = useDeferredPanel(Notifications)
  const open = panel.control.open
  // An open panel shows every item, so they are read: the dot goes at once, and for items that arrive while it is open.
  useEffect(() => {
    if (open && unread > 0) markNotificationsSeen()
  }, [open, unread])
  return (
    <>
      <UnreadNotificationsSource />
      <IconTrigger label={t("Notifications")} data-header-trigger="notifications" {...panel.triggerProps}>
        <Bell className="size-[18px]" />
        {unread > 0 ? <span aria-hidden className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-brand" /> : null}
      </IconTrigger>
      {panel.used ? <Notifications control={panel.control} /> : null}
    </>
  )
}
