"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

type DetailActionTabItem<T extends string = string> = {
  id: T
  label: string
}

type Props<T extends string> = {
  items: readonly DetailActionTabItem<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
  /** Extra classes for each tab, as UnderlineTabStrip's `tabClassName`. Leave unset: every detail page shares one size. */
  tabClassName?: string
}

export function DetailActionTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  tabClassName,
}: Props<T>) {
  const { t } = useTranslation()

  return (
    <div
      role="tablist"
      aria-label={t(ariaLabel)}
      className={cn(
        "flex max-w-full items-center gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {items.map((item) => {
        const active = value === item.id
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-state={active ? "active" : "inactive"}
            onClick={() => onChange(item.id)}
            // B3's style at A15's size (32px, 14px medium, 8px corners): plain text, the active tab on the light
            // gray fill, a gray hover. One padding for both states so switching tabs never shifts the row.
            className={cn(
              "inline-flex h-8 shrink-0 items-center rounded-radius-control-secondary px-3 text-[14px] font-medium leading-5 text-muted-foreground transition-colors hover:bg-control-secondary hover:text-foreground",
              active && "bg-control-secondary text-foreground",
              tabClassName,
            )}
          >
            {t(item.label)}
          </button>
        )
      })}
    </div>
  )
}
