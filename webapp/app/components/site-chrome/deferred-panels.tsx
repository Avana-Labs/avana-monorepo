"use client"

import dynamic from "next/dynamic"
import { useEffect, useState } from "react"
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
import { UnreadNotificationsSource, useUnreadNotifications } from "./unread-notifications"

/*
 * Each header panel is a plain trigger until the user shows intent: hover or focus downloads the panel's code,
 * a click mounts it already open. The loading state renders the same trigger, so nothing shifts. Quick actions live in
 * the wallet's account panel (H16), so the header has no panel of its own for them.
 */

const loadLanguage = () => import("./language-menu").then((mod) => mod.LanguageMenu)
const loadSettings = () => import("./settings-menu").then((mod) => mod.SettingsMenu)
const loadNotifications = () => import("./notifications-drawer").then((mod) => mod.NotificationsDrawer)

function IconPlaceholder({
  label,
  icon,
  onClick,
  onIntent,
  dot = false,
  name,
}: {
  label: string
  icon: React.ReactNode
  onClick?: () => void
  onIntent?: () => void
  dot?: boolean
  /** Lets another panel open this one (the drawer's gear opens Settings). */
  name?: string
}) {
  return (
    <IconTrigger
      label={label}
      aria-haspopup="dialog"
      aria-expanded="false"
      data-header-trigger={name}
      onClick={onClick}
      onPointerEnter={onIntent}
      onFocus={onIntent}
    >
      {icon}
      {dot ? <span aria-hidden className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-brand" /> : null}
    </IconTrigger>
  )
}

// Language and Settings also download once the page is idle (a phone has no hover), so the first tap opens them at once.
const Language = preloadedComponent(loadLanguage, () => <IconPlaceholder label="" icon={<GlobeOutline className="size-[18px]" />} />)

export function DeferredLanguageMenu() {
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  if (requested) return <Language initialOpen />
  return (
    <IconPlaceholder
      label={t("Language")}
      icon={<GlobeOutline className="size-[18px]" />}
      onClick={() => setRequested(true)}
      onIntent={() => void Language.preload().catch(() => undefined)}
    />
  )
}

const SettingsPanel = preloadedComponent(loadSettings, () => <IconPlaceholder label="" icon={<Settings className="size-[18px]" />} />)

/** How long after the page's load the idle read of the router approvals may wait at most. */
const APPROVALS_IDLE_TIMEOUT_MS = 4000

/**
 * Reads the signed-in wallet's router approvals once the page is idle, while Settings lists them (One approval per
 * token off), so the list is there when Settings opens. The read is kept per wallet and network for the session.
 */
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
  const [requested, setRequested] = useState(false)
  useIdleRouterApprovals()
  if (requested) return <SettingsPanel initialOpen />
  return (
    <IconPlaceholder
      label={t("Settings")}
      name="settings"
      icon={<Settings className="size-[18px]" />}
      onClick={() => setRequested(true)}
      onIntent={() => void SettingsPanel.preload().catch(() => undefined)}
    />
  )
}

const Notifications = dynamic(loadNotifications, {
  ssr: false,
  loading: () => <IconPlaceholder label="" icon={<Bell className="size-[18px]" />} />,
})

/** The bell: an unread dot when the signed-in wallet has unread notifications; the drawer loads on first use. */
export function NotificationsButton() {
  const { t } = useTranslation()
  const unread = useUnreadNotifications()
  const [requested, setRequested] = useState(false)
  return (
    <>
      <UnreadNotificationsSource />
      {requested ? (
        <Notifications initialOpen />
      ) : (
        <IconPlaceholder
          label={t("Notifications")}
          icon={<Bell className="size-[18px]" />}
          dot={unread > 0}
          name="notifications"
          onClick={() => setRequested(true)}
          onIntent={() => void loadNotifications()}
        />
      )}
    </>
  )
}
