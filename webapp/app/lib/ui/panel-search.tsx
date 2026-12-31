"use client"

import type { MutableRefObject } from "react"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { CloseIcon } from "@/app/lib/ui/market-filter-pill"
import { MENU_DIVIDER } from "@/app/lib/ui/menu-surface"

/** Inline so it stays crisp at 16–18px and inherits currentColor. */
export function SearchIcon({ className, strokeWidth = 1.8 }: { className?: string; strokeWidth?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={cn("size-[18px] shrink-0", className)}>
      <path d="m20 20-3.6-3.6" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <circle cx="10.75" cy="10.75" r="6.25" stroke="currentColor" strokeWidth={strokeWidth} />
    </svg>
  )
}

/** A menu's search row: magnifier, input and a clear button (market filters, language and currency pickers). */
export function PanelSearch({
  value,
  onChange,
  placeholder,
  inputRef,
  autoFocus = false,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  inputRef?: MutableRefObject<HTMLInputElement | null>
  autoFocus?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <label className={cn("flex h-9 shrink-0 items-center gap-2.5 border-b px-3.5 text-muted-foreground", MENU_DIVIDER, className)}>
      <SearchIcon className="size-[15px]" strokeWidth={1.5} />
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        // A dropdown menu reads letters as "jump to item": the input keeps its own keys.
        onKeyDown={(event) => {
          if (event.key !== "Escape" && event.key !== "ArrowDown" && event.key !== "Tab") event.stopPropagation()
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground max-md:text-[16px]"
      />
      {value ? (
        <button
          type="button"
          aria-label={t("Clear search")}
          onClick={() => onChange("")}
          className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
        >
          <CloseIcon className="size-3.5" />
        </button>
      ) : null}
    </label>
  )
}
