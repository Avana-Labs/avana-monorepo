"use client"

import { useEffect } from "react"
import { api } from "@/convex/_generated/api"
import { useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { setUnreadNotifications } from "./unread-notifications"
import { useSandboxAlertArgs } from "./use-notification-feed"

/** The signed-in wallet's unread count, written to the bell's store; zero again when it unmounts. */
export default function UnreadNotificationsConnected({ wallet }: { wallet: string }) {
  const alerts = useSandboxAlertArgs()
  const count = useSharedQuery(api.wallet.notifications.unreadCount, { wallet, ...alerts }) as number | null | undefined
  useEffect(() => {
    setUnreadNotifications(typeof count === "number" ? count : 0)
  }, [count])
  useEffect(() => () => setUnreadNotifications(0), [])
  return null
}
