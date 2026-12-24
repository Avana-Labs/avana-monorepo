"use client"

import * as DialogPrimitive from "@radix-ui/react-dialog"
import { ChevronLeft, ChevronRight, X } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { OVERLAY_SCRIM_CLASS } from "@/app/components/card-surface-tokens"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

const ROUND_BUTTON =
  "grid size-10 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"

/**
 * A sent image opened over the chat, as the Claude app does (Josue, 24 Dec: a tap opened the raw file in a new tab).
 * The whole picture, fit to the screen; ← and → (or the side buttons) step through the message's images; Esc, ✕ or a
 * tap outside closes it. Esc closes only the viewer: /ask leaves an open dialog's Esc to the dialog.
 */
export function AskAIImageViewer({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: readonly string[]
  index: number | null
  onIndexChange: (index: number) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const open = index !== null && index >= 0 && index < images.length
  const many = images.length > 1
  const step = useCallback(
    (by: 1 | -1) => {
      if (index === null || !many) return
      onIndexChange((index + by + images.length) % images.length)
    },
    [images.length, index, many, onIndexChange],
  )
  useEffect(() => {
    if (!open || !many) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") step(1)
      else if (event.key === "ArrowLeft") step(-1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [many, open, step])

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            "fixed inset-0 z-50 data-[state=open]:animate-in data-[state=open]:fade-in-0",
            OVERLAY_SCRIM_CLASS,
          )}
        />
        <DialogPrimitive.Content
          data-testid="ask-ai-image-viewer"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 md:p-12"
          onClick={(event) => {
            // A tap on the dim space around the picture closes it, as the Claude app's viewer does.
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <DialogPrimitive.Title className="sr-only">{t("Open image")}</DialogPrimitive.Title>
          {open ? (
            // eslint-disable-next-line @next/next/no-img-element -- storage and local object URLs: next/image cannot load them.
            <img
              src={images[index]}
              alt=""
              className="max-h-full max-w-full rounded-xl object-contain shadow-elev-2"
              data-testid="ask-ai-image-viewer-image"
            />
          ) : null}
          <DialogPrimitive.Close aria-label={t("Close image")} className={cn(ROUND_BUTTON, "absolute right-4 top-4")}>
            <X className="size-5" aria-hidden />
          </DialogPrimitive.Close>
          {many ? (
            <>
              <button
                type="button"
                aria-label={t("Previous image")}
                onClick={() => step(-1)}
                className={cn(ROUND_BUTTON, "absolute start-3 top-1/2 -translate-y-1/2 md:start-6")}
              >
                <ChevronLeft className="size-5 rtl:-scale-x-100" aria-hidden />
              </button>
              <button
                type="button"
                aria-label={t("Next image")}
                onClick={() => step(1)}
                className={cn(ROUND_BUTTON, "absolute end-3 top-1/2 -translate-y-1/2 md:end-6")}
              >
                <ChevronRight className="size-5 rtl:-scale-x-100" aria-hidden />
              </button>
              <div className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-[13px] tabular-nums text-white">
                {(index ?? 0) + 1} / {images.length}
              </div>
            </>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** The viewer's open picture: which of a message's images is showing, or none. */
export function useImageViewer() {
  const [index, setIndex] = useState<number | null>(null)
  return { index, open: setIndex, close: () => setIndex(null) }
}
