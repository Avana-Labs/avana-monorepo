"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { signOutSiwe } from "@/app/lib/siwe/auth-store"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"

export function SignOutEverywhereButton() {
  const session = useSiweToken()
  const router = useRouter()
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!session) return null

  async function signOut() {
    setBusy(true)
    setFailed(false)
    if (await signOutSiwe(true)) router.refresh()
    else setFailed(true)
    setBusy(false)
  }

  return (
    <div className="mt-4">
      <button type="button" onClick={() => void signOut()} disabled={busy} className="text-sm underline disabled:opacity-50">
        {t("Sign out everywhere")}
      </button>
      {failed && <p role="alert" className="mt-1 text-sm">{t("Could not sign out. Try again.")}</p>}
    </div>
  )
}
