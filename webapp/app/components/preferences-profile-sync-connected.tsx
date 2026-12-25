"use client"

import { useConvexAuth, useMutation } from "convex/react"
import { useEffect, useRef } from "react"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { useDisplayPreferences } from "@/app/components/display-preferences"
import { useTheme } from "@/app/components/theme-provider"
import {
  applyRemotePreferences,
  normalizePreferences,
  serializePreferences,
  snapshotLocalPreferences,
  type StoredPreferences,
} from "@/app/components/preferences-sync"
import {
  fromRemoteAppSettings,
  serializeAppSettings,
  setAppSettings,
  toRemoteAppSettings,
  useAppSettings,
  type AppSettings,
} from "@/app/lib/settings/app-settings"

/**
 * A profile's settings as a patch that replaces the per-position alert levels too: `setAppSettings` merges the alerts,
 * so a profile without any kept the previous wallet's, and its "under your 2.00 alert" beside Settings' own level.
 */
function withOwnPositionAlerts(remote: AppSettings): AppSettings {
  return { ...remote, alerts: { ...remote.alerts, positions: remote.alerts.positions } }
}

/**
 * Keeps signed-in display preferences (theme / language / currency / show-$) aligned
 * with the Convex wallet profile across devices.
 *
 * - Bootstrap once per wallet: pull remote if present, otherwise seed from local.
 * - After bootstrap: apply any later remote preference updates (other device / tab via Convex).
 * - Local changes debounce-push to Convex; lastSavedKeyRef prevents echo loops.
 * - Applying remote updates local React state → localStorage → same-browser tab sync.
 */
export function PreferencesProfileSyncConnected({ wallet }: { wallet: string }) {
  const { isAuthenticated } = useConvexAuth()
  const { theme, setTheme } = useTheme()
  const { language, setLanguage, currency, setCurrency, showDollarAmounts, setShowDollarAmounts } =
    useDisplayPreferences()
  const profile = useTabRead(api.wallet.profiles.getMine, isAuthenticated ? {} : "skip") as
    { preferences?: StoredPreferences & Record<string, unknown>; preferencesUpdatedAt?: number } | null | undefined
  const savePreferences = useMutation(api.wallet.profiles.savePreferences)
  const bootstrappedWalletRef = useRef<string | null>(null)
  const lastSavedKeyRef = useRef<string | null>(null)
  // When this browser last changed a preference. A remote row older than that is the echo of an earlier push
  // (two quick changes): applying it would undo the newer change, so it is skipped until the newer push lands.
  const lastLocalChangeAtRef = useRef(0)
  // Only for a few seconds after a local change: device clocks differ, so an older stamp from another device later on
  // is a real change, not an echo.
  const remoteIsStale = (updatedAt: number | undefined) =>
    Date.now() - lastLocalChangeAtRef.current < 5_000 && (updatedAt ?? 0) < lastLocalChangeAtRef.current

  // Pull: bootstrap + live remote updates for the active wallet.
  useEffect(() => {
    if (!isAuthenticated || profile === undefined) return

    const local = { theme, language, currency, showDollarAmounts }
    const setters = { setTheme, setLanguage, setCurrency, setShowDollarAmounts }
    const remote = normalizePreferences(profile?.preferences)
    const isBootstrap = bootstrappedWalletRef.current !== wallet

    if (isBootstrap) {
      if (remote) {
        const remoteKey = serializePreferences(remote)
        lastSavedKeyRef.current = remoteKey
        applyRemotePreferences(remote, local, setters)
      } else {
        const localPreferences = snapshotLocalPreferences(local)
        lastSavedKeyRef.current = serializePreferences(localPreferences)
        void savePreferences({ preferences: localPreferences }).catch((error: unknown) => {
          lastSavedKeyRef.current = null
          if (process.env.NODE_ENV !== "production") {
            console.warn("[preferences-sync] failed to persist initial preferences to Convex:", error)
          }
        })
      }
      bootstrappedWalletRef.current = wallet
      return
    }

    // Live multi-device: another client wrote preferences; apply if they differ from our echo key.
    if (!remote) return
    const remoteKey = serializePreferences(remote)
    if (remoteKey === lastSavedKeyRef.current) return
    if (remoteIsStale(profile?.preferencesUpdatedAt)) return

    lastSavedKeyRef.current = remoteKey
    applyRemotePreferences(remote, local, setters)
  }, [
    currency,
    isAuthenticated,
    language,
    savePreferences,
    setCurrency,
    setLanguage,
    setShowDollarAmounts,
    setTheme,
    showDollarAmounts,
    profile,
    theme,
    wallet,
  ])

  // Push: local UI changes → Convex (skipped when key matches what we last pulled/pushed).
  useEffect(() => {
    if (!isAuthenticated || bootstrappedWalletRef.current !== wallet) return
    const nextPreferences = snapshotLocalPreferences({ theme, language, currency, showDollarAmounts })
    const nextKey = serializePreferences(nextPreferences)
    if (nextKey === lastSavedKeyRef.current) return
    // Stamped at the local change, not the push, so an echo arriving during the debounce is already stale.
    const changedAt = Date.now()
    lastLocalChangeAtRef.current = changedAt
    const timeoutId = window.setTimeout(() => {
      lastSavedKeyRef.current = nextKey
      void savePreferences({ preferences: nextPreferences, clientUpdatedAt: changedAt }).catch((error: unknown) => {
        lastSavedKeyRef.current = null
        if (process.env.NODE_ENV !== "production") {
          console.warn("[preferences-sync] failed to persist display preferences to Convex:", error)
        }
      })
    }, 250)
    return () => window.clearTimeout(timeoutId)
  }, [currency, isAuthenticated, language, savePreferences, showDollarAmounts, theme, wallet])

  // The Settings panel's other values (compact numbers, slippage, deadline, approvals, alerts, Ask AI): the same
  // bootstrap / live pull / debounced push, keyed separately so either side can change without echoing the other.
  const settings = useAppSettings()
  const settingsBootstrappedRef = useRef<string | null>(null)
  const lastSettingsKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!isAuthenticated || profile === undefined) return
    const remote = fromRemoteAppSettings(profile?.preferences)
    if (settingsBootstrappedRef.current !== wallet) {
      settingsBootstrappedRef.current = wallet
      if (remote) {
        lastSettingsKeyRef.current = serializeAppSettings(remote)
        setAppSettings(withOwnPositionAlerts(remote))
      } else {
        // No remote settings yet: the push below seeds them from this browser, but never with the per-position alert
        // levels another wallet set here (they are that wallet's positions, not this one's).
        setAppSettings({ alerts: { positions: undefined } })
      }
      return
    }
    if (!remote) return
    const remoteKey = serializeAppSettings(remote)
    if (remoteKey === lastSettingsKeyRef.current) return
    if (remoteIsStale(profile?.preferencesUpdatedAt)) return
    lastSettingsKeyRef.current = remoteKey
    setAppSettings(withOwnPositionAlerts(remote))
  }, [isAuthenticated, profile, wallet])

  useEffect(() => {
    if (!isAuthenticated || settingsBootstrappedRef.current !== wallet) return
    const nextKey = serializeAppSettings(settings)
    if (nextKey === lastSettingsKeyRef.current) return
    // Stamped at the local change, not the push, so an echo arriving during the debounce is already stale.
    const changedAt = Date.now()
    lastLocalChangeAtRef.current = changedAt
    const timeoutId = window.setTimeout(() => {
      lastSettingsKeyRef.current = nextKey
      void savePreferences({ preferences: toRemoteAppSettings(settings), clientUpdatedAt: changedAt }).catch((error: unknown) => {
        lastSettingsKeyRef.current = null
        if (process.env.NODE_ENV !== "production") {
          console.warn("[preferences-sync] failed to persist settings to Convex:", error)
        }
      })
    }, 400)
    return () => window.clearTimeout(timeoutId)
  }, [isAuthenticated, savePreferences, settings, wallet])

  return null
}
