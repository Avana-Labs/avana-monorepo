"use client"

import { useCallback } from "react"
import { api } from "@/convex/_generated/api"
import { makeFunctionReference } from "convex/server"
import { sharedMutation, useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { getAppSettings, setAppSettings, type HealthFactorAlert } from "@/app/lib/settings/app-settings"
import type { Digest } from "./notification-digest"
import { useSandboxAlertArgs } from "./use-notification-feed"

/** The Sandbox engine's preview switch (wallet/notifications.ts there); a chain backend has no such function. */
const PREVIEW_CRITICAL = makeFunctionReference<"mutation", { wallet: string; on: boolean }, { previewUntil: number }>(
  "wallet/notifications:previewCritical",
)

export type AskAiQuota = { used: number; limit: number }

export type NotificationDigest = {
  wallet: string | null
  sandbox: boolean
  /** Undefined while loading, null when the read failed. */
  digest: Digest | null | undefined
  /** Ask AI questions used and allowed today; null when not known (Sandbox, signed out). */
  quota: AskAiQuota | null
  setPositionAlert(key: string, below: HealthFactorAlert): void
  /** Sandbox only: shows the critical banner on the riskiest position for ten minutes, or stops it. */
  previewCritical?: (on: boolean) => void
}

/** The wallet's drawer digest, shared by the drawer, the bell's dot and the critical banner. */
export function useNotificationDigest(): NotificationDigest {
  const sandbox = useIsSandbox()
  const { authedWallet, isSignedIn } = useSiweAuth()
  const wallet = sandbox ? SANDBOX_WALLET_ADDRESS : isSignedIn && authedWallet ? authedWallet : null
  const alerts = useSandboxAlertArgs()
  const digest = useSharedQuery(api.wallet.notifications.digest, wallet ? { wallet, ...alerts } : "skip") as
    | Digest
    | null
    | undefined
  // The quota is the wallet's own (its session's subject); the Sandbox wallet has none.
  const served = useSharedQuery(api.askAI.quota, wallet && !sandbox ? {} : "skip") as
    | { used: number; limit: number }
    | null
    | undefined
  const quota = served && Number.isFinite(served.limit) && served.limit > 0 ? { used: served.used, limit: served.limit } : null

  const setPositionAlert = useCallback((key: string, below: HealthFactorAlert) => {
    const current = getAppSettings().alerts.positions ?? []
    setAppSettings({ alerts: { positions: [...current.filter((p) => p.key !== key), { key, below }] } })
  }, [])
  const previewCritical = useCallback(
    (on: boolean) => {
      if (wallet) void sharedMutation(PREVIEW_CRITICAL, { wallet, on }).catch(() => undefined)
    },
    [wallet],
  )

  return { wallet, sandbox, digest, quota, setPositionAlert, ...(sandbox ? { previewCritical } : {}) }
}
