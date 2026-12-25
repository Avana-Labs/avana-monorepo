"use client"

import { useEffect, useRef } from "react"
import { usePathname } from "next/navigation"

export function ScrollResetOnNavigate() {
  const pathname = usePathname()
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
  }, [pathname])

  return null
}
