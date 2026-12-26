"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { NotFoundContent } from "@/app/not-found-content"
import { readActionAddress } from "@/app/lib/action-system/action-words"
import { openedActionsHere, rememberOpenedAction } from "@/app/lib/action-system/opened-from-app"

const currentHref = () => `${window.location.pathname}${window.location.search}`

export function RememberActionLink() {
  useEffect(() => {
    const path = window.location.pathname
    // The address the page opened at, or the one its form wrote in its place (a pool picked there).
    const keep = () => {
      if (window.location.pathname === path || readActionAddress(window.location.pathname)) rememberOpenedAction(currentHref())
    }
    keep()
    window.addEventListener("pagehide", keep)
    return () => window.removeEventListener("pagehide", keep)
  }, [])
  return null
}

export function ActionLinkGate() {
  const router = useRouter()
  const asked = useRef(false)
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    if (openedActionsHere().includes(currentHref())) router.refresh()
    else setRefused(true)
  }, [router])
  return refused ? (
    <NotFoundContent />
  ) : (
    <main aria-busy="true" data-testid="action-link-gate" className="min-h-[calc(100dvh-12rem)] bg-background" />
  )
}
