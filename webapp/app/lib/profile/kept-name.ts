"use client"

import { useEffect, useMemo } from "react"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"

const nameKey = (wallet: string) => `avana:profile-name:v1:${wallet.toLowerCase()}`

/**
 * The saved name this device last read for a wallet, and keeping the live one once it is read: a page paints the person's
 * name at once (a greeting never shows nameless first and then gains the name), and the live read replaces it.
 * `kept` is undefined before the page hydrates or without a wallet, else the name kept (null: the wallet saved none).
 */
export function useKeptProfileName(walletId: string | null | undefined, live: { loaded: boolean; name: string | null }) {
  const hydrated = useHydrated()
  const kept = useMemo(
    () =>
      hydrated && walletId
        ? safeReadParsed<{ name: string | null } | null>(
            nameKey(walletId),
            (raw) => {
              const value: unknown = JSON.parse(raw)
              return { name: typeof value === "string" && value ? value : null }
            },
            () => null,
          )
        : null,
    [hydrated, walletId],
  )
  useEffect(() => {
    if (live.loaded && walletId) safeSetItem(nameKey(walletId), JSON.stringify(live.name))
  }, [live.loaded, live.name, walletId])
  return kept ?? undefined
}
