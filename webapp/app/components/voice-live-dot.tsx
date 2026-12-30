"use client"

import { usePathname } from "next/navigation"
import { useVoiceLive } from "@/app/ask/voice-live"

/** A small purple dot on Ask AI's link while its mic is on and another page shows, so it never listens unseen. */
export function VoiceLiveDot({ className = "" }: { className?: string }) {
  const live = useVoiceLive()
  const pathname = usePathname()
  if (!live || pathname === "/ask") return null
  return (
    <span
      aria-hidden
      data-testid="voice-live-dot"
      className={`pointer-events-none absolute size-1.5 rounded-full bg-brand motion-safe:animate-pulse ${className}`}
    />
  )
}
