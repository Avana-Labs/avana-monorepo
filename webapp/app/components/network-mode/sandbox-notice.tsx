"use client"

import { useEffect } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * "You're in Sandbox. All activity is simulated." Shown each time a Sandbox page loads. It never
 * blocks: the page stays usable underneath, and any click, tap or Escape dismisses it (the click
 * still reaches what it was aimed at).
 */
export function SandboxNotice({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation()

  useEffect(() => {
    const dismiss = () => onDismiss()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss()
    }
    // Registered after the frame that opened it, so the opening interaction does not close it.
    const frame = window.requestAnimationFrame(() => {
      window.addEventListener("pointerdown", dismiss, { capture: true })
      window.addEventListener("keydown", onKey, { capture: true })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("pointerdown", dismiss, { capture: true })
      window.removeEventListener("keydown", onKey, { capture: true })
    }
  }, [onDismiss])

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[72px] z-[150] flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto max-w-[460px] rounded-full border border-border bg-background/95 px-4 py-2.5 text-center text-sm font-medium text-foreground shadow-lg backdrop-blur dark:border-white/12 dark:bg-[#1a1a1a]/95"
      >
        {t("You're in Sandbox. All activity is simulated.")}
      </div>
    </div>
  )
}
