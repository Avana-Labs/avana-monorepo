"use client"

import dynamic from "next/dynamic"
import { lazy, Suspense, useState } from "react"
import { Bell, GlobeOutline, Settings } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { IconTrigger, MoreTrigger, NetworkTrigger } from "./chrome-triggers"
import { useNetworkTriggerLabel } from "./network-label"
import { UnreadNotificationsSource, useUnreadNotifications } from "./unread-notifications"

/*
 * Each header panel is a plain trigger until the user shows intent: hover or focus downloads the panel's code,
 * a click mounts it already open. The loading state renders the same trigger, so nothing shifts.
 */

const loadNetwork = () => import("./network-picker").then((mod) => mod.NetworkPickerMenu)
const loadMore = () => import("./more-menu").then((mod) => mod.MoreMenu)
const loadLanguage = () => import("./language-menu").then((mod) => mod.LanguageMenu)
const loadSettings = () => import("./settings-menu").then((mod) => mod.SettingsMenu)
const loadNotifications = () => import("./notifications-drawer").then((mod) => mod.NotificationsDrawer)

function NetworkPlaceholder(props: { onClick?: () => void; onIntent?: () => void }) {
  const { t } = useTranslation()
  const network = useNetworkMenu()
  const label = useNetworkTriggerLabel()
  return (
    <NetworkTrigger
      code={network.current}
      label={label}
      ariaLabel={t("Network")}
      aria-haspopup="menu"
      aria-expanded="false"
      onClick={props.onClick}
      onPointerEnter={props.onIntent}
      onFocus={props.onIntent}
    />
  )
}

const NetworkMenu = dynamic(loadNetwork, { ssr: false, loading: () => <NetworkPlaceholder /> })

export function DeferredNetworkPicker() {
  const [requested, setRequested] = useState(false)
  if (requested) return <NetworkMenu initialOpen />
  return <NetworkPlaceholder onClick={() => setRequested(true)} onIntent={() => void loadNetwork()} />
}

const More = lazy(() => loadMore().then((MoreMenu) => ({ default: MoreMenu })))

export function DeferredMoreMenu({ linkClassName }: { linkClassName: string }) {
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  const placeholder = (
    <MoreTrigger
      label={t("More")}
      linkClassName={linkClassName}
      aria-haspopup="menu"
      aria-expanded="false"
      onClick={() => setRequested(true)}
      onPointerEnter={() => void loadMore()}
      onFocus={() => void loadMore()}
    />
  )
  if (!requested) return placeholder
  return (
    <Suspense fallback={placeholder}>
      <More linkClassName={linkClassName} initialOpen />
    </Suspense>
  )
}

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

const Language = dynamic(loadLanguage, {
  ssr: false,
  loading: () => <IconPlaceholder label="" icon={<GlobeOutline className="size-[18px]" />} />,
})

export function DeferredLanguageMenu() {
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  if (requested) return <Language initialOpen />
  return (
    <IconPlaceholder
      label={t("Language")}
      icon={<GlobeOutline className="size-[18px]" />}
      onClick={() => setRequested(true)}
      onIntent={() => void loadLanguage()}
    />
  )
}

const SettingsPanel = dynamic(loadSettings, {
  ssr: false,
  loading: () => <IconPlaceholder label="" icon={<Settings className="size-[18px]" />} />,
})

export function DeferredSettingsMenu() {
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  if (requested) return <SettingsPanel initialOpen />
  return (
    <IconPlaceholder
      label={t("Settings")}
      name="settings"
      icon={<Settings className="size-[18px]" />}
      onClick={() => setRequested(true)}
      onIntent={() => void loadSettings()}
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
