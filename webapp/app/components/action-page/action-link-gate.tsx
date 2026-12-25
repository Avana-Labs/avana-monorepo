"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { NotFoundContent } from "@/app/not-found-content"

/** This tab's action addresses the app itself opened, newest last: a reload of one has to work. */
const OPENED_KEY = "avana.opened-actions"
const MAX_OPENED = 20

const currentHref = () => `${window.location.pathname}${window.location.search}`

function openedHere(): string[] {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(OPENED_KEY) ?? "[]")
    return Array.isArray(stored) ? stored.filter((href) => typeof href === "string") : []
  } catch {
    return []
  }
}

function remember(href: string) {
  try {
    const next = [...openedHere().filter((entry) => entry !== href), href].slice(-MAX_OPENED)
    window.sessionStorage.setItem(OPENED_KEY, JSON.stringify(next))
  } catch {
    // Storage blocked: a reload of this page then reads as an outside link.
  }
}

/** On an action page the app opened: keeps its address, as it stands when the page is left, for this tab's reloads. */
export function RememberActionLink() {
  useEffect(() => {
    const path = window.location.pathname
    const keep = () => {
      if (window.location.pathname === path) remember(currentHref())
    }
    keep()
    window.addEventListener("pagehide", keep)
    return () => window.removeEventListener("pagehide", keep)
  }, [])
  return null
}

/**
 * An action page asked for from outside the app (`openedFromApp`). It is the not-found page, unless this tab opened
 * the very same address from inside Avana before (a reload): the page is then read again, by the app itself.
 */
export function ActionLinkGate() {
  const router = useRouter()
  const asked = useRef(false)
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    if (openedHere().includes(currentHref())) router.refresh()
    else setRefused(true)
  }, [router])
  return refused ? (
    <NotFoundContent />
  ) : (
    <main aria-busy="true" data-testid="action-link-gate" className="min-h-[calc(100dvh-12rem)] bg-background" />
  )
}
