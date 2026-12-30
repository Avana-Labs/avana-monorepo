"use client"

import { useEffect, useRef } from "react"
import { usePathname } from "next/navigation"
import { useOnActionPage } from "@/app/lib/action-system/use-on-action-page"

export function ScrollResetOnNavigate() {
  const pathname = usePathname()
  // A market page and an action on it share a pathname.
  const actionPage = useOnActionPage()
  const isPopRef = useRef(false)

  useEffect(() => {
    const onPopState = () => {
      isPopRef.current = true
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  useEffect(() => {
    if (isPopRef.current) {
      isPopRef.current = false
      return
    }
    // An anchored (#hash) navigation should scroll to its target, not the top.
    if (window.location.hash) return
    window.scrollTo(0, 0)
  }, [pathname, actionPage])

  return null
}
