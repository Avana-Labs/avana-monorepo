"use client"

import type { MutableRefObject, ReactNode } from "react"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { FacetId } from "@/app/lib/markets/filters"

export function CloseIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={cn("size-4 shrink-0", className)}>
      <path d="M7 7l10 10M17 7 7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

export const PILL_BASE =
  "group/pill inline-flex h-8 shrink-0 items-center rounded-full border text-[13px] font-medium transition-colors " +
  "border-border bg-background text-foreground hover:bg-hover " +
  "dark:border-white/10 dark:text-white"

export const PILL_OPEN = "bg-hover border-foreground/25 dark:border-white/25"

export const PILL_SELECTED =
  "border-brand-light bg-brand-soft hover:bg-brand-soft dark:border-brand/40 dark:bg-brand/15 dark:hover:bg-brand/20"

export const FACET_TITLES: Record<FacetId, string> = {
  chains: "Chains",
  hubs: "Hubs",
  markets: "Markets",
  assets: "Assets",
}

/** Chains never shows the pill's ×; the other facets do once something is selected. */
export function showsClear(facet: FacetId, selectedCount: number) {
  return selectedCount > 0 && facet !== "chains"
}

export function pillTriggerClass(facet: FacetId, selectedCount: number) {
  return cn(
    "inline-flex h-full items-center gap-1.5 rounded-full pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring",
    showsClear(facet, selectedCount) ? "pr-1" : "pr-3",
  )
}

export function useClearFacetLabel(facet: FacetId) {
  const { t } = useTranslation()
  return t("Clear {facet} filter").replace("{facet}", t(FACET_TITLES[facet]))
}

export function PillClearButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="mr-1.5 inline-flex size-6 items-center justify-center rounded-full text-foreground/70 transition-colors hover:bg-hover hover:text-foreground dark:text-white/70 dark:hover:text-white"
    >
      <CloseIcon />
    </button>
  )
}

export type FacetPopoverProps = {
  facet: FacetId
  trigger: (open: boolean) => ReactNode
  panelWidth: number
  fitContent?: boolean
  rowCount: number
  onClearFacet: () => void
  selectedCount: number
  children: (inputRef: MutableRefObject<HTMLInputElement | null>) => ReactNode
  initialOpen?: boolean
}

export function StaticFacetPill({
  facet,
  trigger,
  selectedCount,
  onClearFacet,
  onOpen,
}: FacetPopoverProps & { onOpen: () => void }) {
  const clearLabel = useClearFacetLabel(facet)
  return (
    <span
      className={cn(PILL_BASE, selectedCount > 0 && PILL_SELECTED)}
      data-facet={facet}
      data-state="closed"
      data-pill="static"
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={false}
        data-state="closed"
        onClick={onOpen}
        className={pillTriggerClass(facet, selectedCount)}
      >
        {trigger(false)}
      </button>
      {showsClear(facet, selectedCount) ? <PillClearButton label={clearLabel} onClick={onClearFacet} /> : null}
    </span>
  )
}
