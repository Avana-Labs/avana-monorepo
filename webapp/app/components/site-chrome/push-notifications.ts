"use client"

import { useCallback, useEffect, useState } from "react"
import { api } from "@/convex/_generated/api"
import { pushWallet, rememberPushWallet } from "@/app/lib/push/browser-subscription"
import { sharedMutation, useSharedQuery } from "@/app/lib/convex/shared-client-query"

export type PushState = "idle" | "working" | "enabled" | "denied" | "failed"

/** VAPID public keys travel base64url; `PushManager.subscribe` wants the raw bytes. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/")
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function bytesToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return ""
  let binary = ""
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function browserSupportsPush(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
}

/**
 * Web Push for the signed-in wallet: supported when the browser has Push and the deployment has a VAPID key; enable
 * asks for permission, registers `/sw.js` and stores the subscription in Convex.
 */
export function usePushNotifications(wallet: string | null) {
  const publicKey = useSharedQuery(api.wallet.push.publicKey, wallet ? {} : "skip") as string | null | undefined
  const [state, setState] = useState<PushState>("idle")
  const supported = browserSupportsPush() && typeof publicKey === "string" && publicKey.length > 0

  useEffect(() => {
    if (!supported) return
    if (Notification.permission === "denied") {
      setState("denied")
      return
    }
    let cancelled = false
    void navigator.serviceWorker
      .getRegistration("/sw.js")
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => {
        // On for this wallet only: a subscription another wallet turned on is not this one's.
        if (!cancelled) setState(subscription && wallet && pushWallet() === wallet.toLowerCase() ? "enabled" : "idle")
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [supported, wallet])

  const enable = useCallback(async () => {
    if (!supported || !wallet || !publicKey) return
    setState("working")
    try {
      const permission = await Notification.requestPermission()
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "idle")
        return
      }
      const registration = await navigator.serviceWorker.register("/sw.js")
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) }))
      await sharedMutation(api.wallet.push.subscribe, {
        wallet,
        endpoint: subscription.endpoint,
        p256dh: bytesToBase64Url(subscription.getKey("p256dh")),
        auth: bytesToBase64Url(subscription.getKey("auth")),
      })
      rememberPushWallet(wallet)
      setState("enabled")
    } catch {
      setState("failed")
    }
  }, [publicKey, supported, wallet])

  return { supported, state, enable }
}
