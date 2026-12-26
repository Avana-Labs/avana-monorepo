"use client"

import { useEffect, useMemo } from "react"
import { setUnreadNotifications } from "./unread-notifications"
import { useNotificationDigest } from "./use-notification-digest"

/** The bell's dot: the items that need the wallet (the drawer's Needs you), written to the bell's store; none again when it unmounts. Transaction receipts live in Activity and never light it. */
export default function UnreadNotificationsConnected({ wallet }: { wallet: string }) {
  const { digest } = useNotificationDigest()
  const ids = useMemo(() => digest?.needs.map((item) => item.id) ?? [], [digest])
  const listed = Boolean(digest)
  useEffect(() => {
    setUnreadNotifications(wallet, ids, listed)
  }, [wallet, ids, listed])
  useEffect(() => () => setUnreadNotifications(null, []), [])
  return null
}
