"use client"

import { useSyncExternalStore } from "react"

const noopSubscribe = () => () => {}

/**
 * An inline script that runs before the page's code: only in the server's HTML and the render that hydrates it. When
 * the browser renders the page itself (Next's error shell, after a 404 thrown by a page), a script React creates never
 * runs and React logs "Encountered a script tag"; the page's own code does that work there.
 */
export function BootScript({ nonce, html }: { nonce?: string; html: string }) {
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  )
  if (hydrated) return null
  // The browser hides a nonce once read, so the hydrating render sees it empty.
  return <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: html }} />
}
