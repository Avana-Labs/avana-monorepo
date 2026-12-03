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
  /** Each tab's type, over the default 15px (16px from sm), as UnderlineTabStrip's `tabClassName`. */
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
        "flex max-w-full items-center gap-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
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
            // Uniswap's Swap/Limit/Buy/Sell: plain text, the active tab on a neutral gray pill. One padding for
            // both states so switching tabs never shifts the row.
            className={cn(
              "shrink-0 rounded-full px-3 py-2 text-[15px] font-normal leading-5 text-muted-foreground transition-[color] hover:text-foreground sm:px-3.5 sm:text-[16px]",
              active && "bg-field-bottom text-foreground",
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
