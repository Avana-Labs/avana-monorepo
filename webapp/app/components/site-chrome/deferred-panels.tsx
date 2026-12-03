"use client"

import dynamic from "next/dynamic"
import { useState } from "react"
import { Bell, GlobeOutline, Settings } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { IconTrigger } from "./chrome-triggers"
import { QuickActionsIcon } from "./quick-actions-icon"
import { UnreadNotificationsSource, useUnreadNotifications } from "./unread-notifications"

/*
 * Each header panel is a plain trigger until the user shows intent: hover or focus downloads the panel's code,
 * a click mounts it already open. The loading state renders the same trigger, so nothing shifts.
 */

const loadActions = () => import("./actions-menu").then((mod) => mod.ActionsMenu)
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

const ActionsPanel = dynamic(loadActions, {
  ssr: false,
  loading: () => <IconPlaceholder label="" name="actions" icon={<QuickActionsIcon />} />,
})

/** Quick actions (the four-square grid): every action, one click from any page. */
export function DeferredActionsMenu() {
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  if (requested) return <ActionsPanel initialOpen />
  return (
    <IconPlaceholder
      label={t("Quick actions")}
      name="actions"
      icon={<QuickActionsIcon />}
      onClick={() => setRequested(true)}
      onIntent={() => void loadActions()}
    />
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
