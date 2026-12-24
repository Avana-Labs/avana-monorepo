"use client"

import { useEffect, useRef, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { useSlidingIndicator } from "@/app/components/motion/use-sliding-indicator"

type SharedTabItem<T extends string> = {
  id: T
  label: ReactNode
  /** The tab's name when its visible label is an icon (or hidden). */
  ariaLabel?: string
}

/** An underline tab's item: an optional count shows in a badge after its label (Portfolio's "Wallet 11"). */
type UnderlineTabItem<T extends string> = SharedTabItem<T> & { count?: number }

/**
 * The active underline of an underline tab: Avana cyan, as the header's active link (P34b). Literal for Tailwind.
 */
export const UNDERLINE_TAB_ACTIVE_BAR_CLASS = "after:bg-brand"

/** A tab's count badge: a light Avana-cyan fill with cyan figures (the brand-soft tokens), in both themes (P34b). */
export const TAB_COUNT_BADGE_CLASS =
  "grid min-w-5 place-items-center rounded-full bg-brand-soft px-1.5 text-[11px] leading-4 tabular-nums text-brand-soft-foreground"

/** A tab label with its count badge. */
export function TabCountLabel({ label, count }: { label: ReactNode; count: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      {label}
      <span className={TAB_COUNT_BADGE_CLASS}>{count}</span>
    </span>
  )
}

/**
 * Pill tabs use CSS for the active-state and press feedback. Framer-motion used to ship
 * on this path (the home workspace indicator) and pulled ~the motion runtime into the
 * first-load JS for every `/` visitor — a CSS `active:scale` is enough.
 */
export function PillTabStrip<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  tabClassName,
}: {
  items: readonly SharedTabItem<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
  tabClassName?: string
}) {
  // The active pill slides to the picked tab; until it is placed (the server's page) the active tab paints its own.
  const pill = useSlidingIndicator<HTMLDivElement>(value)
  return (
    <div
      ref={pill.containerRef}
      role="tablist"
      aria-label={ariaLabel}
      data-slide={pill.ready ? "ready" : undefined}
      className={cn(
        "group/tabs relative flex min-w-0 flex-nowrap items-center gap-0.5 overflow-x-auto sm:gap-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      <span
        aria-hidden
        className="sliding-indicator rounded-full bg-field-bottom"
        data-instant={pill.instant || undefined}
        style={pill.style}
      />
      {items.map((item) => {
        const active = item.id === value
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-label={item.ariaLabel}
            aria-selected={active}
            data-state={active ? "active" : "inactive"}
            onClick={() => onChange(item.id)}
            className={cn(
              "group relative shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[14px] font-medium leading-none transition-[color,background-color,transform] duration-150 ease-out will-change-transform active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100 sm:px-3 sm:text-[15px]",
              active
                ? "bg-field-bottom text-foreground group-data-[slide=ready]/tabs:bg-transparent"
                : "text-muted-foreground hover:text-foreground",
              tabClassName,
            )}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

export function UnderlineTabStrip<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  listClassName,
  tabClassName,
}: {
  items: readonly UnderlineTabItem<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
  listClassName?: string
  tabClassName?: string
}) {
  // The cyan underline slides to the picked tab; until it is placed the active tab draws its own.
  const bar = useSlidingIndicator<HTMLDivElement>(value)
  // A row wider than the screen scrolls inside itself (Activity's seven tabs on a phone): the picked tab, one opened from
  // the address included, is brought into the row's view. Only the row scrolls, never the page.
  const scrollerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scroller = scrollerRef.current
    const active = scroller?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!scroller || !active || scroller.scrollWidth <= scroller.clientWidth) return
    const left = active.offsetLeft
    const right = left + active.offsetWidth
    if (left < scroller.scrollLeft) scroller.scrollLeft = left
    else if (right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth
  }, [value])
  return (
    <div
      ref={scrollerRef}
      className={cn(
        "max-w-full overflow-x-auto overscroll-x-contain border-b border-border/90 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      <div
        ref={bar.containerRef}
        role="tablist"
        aria-label={ariaLabel}
        data-slide={bar.ready ? "ready" : undefined}
        className={cn(
          "group/tabs relative flex h-auto w-full justify-between gap-2 border-0 bg-transparent p-0 sm:inline-flex sm:w-max sm:min-w-max sm:justify-start sm:gap-9",
          listClassName,
        )}
      >
        <span
          aria-hidden
          className="sliding-indicator !top-auto bottom-0 h-[3px] rounded-full bg-brand"
          data-instant={bar.instant || undefined}
          style={bar.box ? { transform: `translateX(${bar.box.x}px)`, width: bar.box.w } : { opacity: 0 }}
        />
        {items.map((item) => {
          const active = item.id === value
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
            aria-label={item.ariaLabel}
              aria-selected={active}
              onClick={() => onChange(item.id)}
              data-state={active ? "active" : "inactive"}
              className={cn(
                "relative h-auto shrink-0 rounded-none border-0 px-0 pb-3 pt-0 text-[15px] font-normal text-muted-foreground transition-colors after:absolute after:bottom-0 after:left-0 after:h-[3px] after:w-full after:rounded-full after:bg-transparent sm:pb-4",
                active
                  ? cn("text-[16px] text-foreground", UNDERLINE_TAB_ACTIVE_BAR_CLASS, "group-data-[slide=ready]/tabs:after:bg-transparent")
                  : "hover:text-foreground",
                tabClassName,
              )}
            >
              {item.count != null ? <TabCountLabel label={item.label} count={item.count} /> : item.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
