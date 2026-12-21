"use client"

import { useEffect } from "react"
import { setUnreadNotifications } from "./unread-notifications"
import { useNotificationDigest } from "./use-notification-digest"

/**
 * The bell's dot: how many items need the wallet (the drawer's Needs you), written to the bell's store; zero again when
 * it unmounts. Transaction receipts live in Activity and never light it.
 */
export default function UnreadNotificationsConnected({ wallet: _wallet }: { wallet: string }) {
  const { digest } = useNotificationDigest()
  const count = digest?.needs.length ?? 0
  useEffect(() => {
    setUnreadNotifications(count)
  }, [count])
  useEffect(() => () => setUnreadNotifications(0), [])
  return null
}
