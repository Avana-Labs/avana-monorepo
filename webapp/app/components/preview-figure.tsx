"use client"

import type { ReactNode } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * Preview (M34): a figure with the small muted "Preview" label under it while the market shows its preview numbers
 * (under 14 days of history, lib/preview-series). Josue, 17 Dec: the rows name their preview figures, as the Loop
 * Featured cards do.
 */
export function PreviewFigure({ preview, children }: { preview?: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  if (!preview) return <>{children}</>
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      {children}
      <span data-preview-label="" className="text-[11px] font-normal text-muted-foreground">
        {t("Preview")}
      </span>
    </span>
  )
}

/** Preview (M34): the small muted "Preview" after a figure's label. */
export function PreviewMark({ preview }: { preview?: boolean }) {
  const { t } = useTranslation()
  return preview ? <span data-preview-label="">· {t("Preview")}</span> : null
}
