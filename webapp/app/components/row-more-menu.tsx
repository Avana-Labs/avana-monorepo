"use client"

import { useState } from "react"
import dynamic from "next/dynamic"
import { MoreHorizontal } from "@/app/components/icons"
import { cn } from "@/lib/utils"

/** One entry of a row's "more" menu: its translated label, its icon's name in ActionIcon, its page. */
export type RowMoreItem = {
  label: string
  icon: string
  href: string
  /**
   * Its group, in Aave's order: pages (View details, Swap, See all markets) first, then the row's actions, and "info"
   * entries (About) go in the closing "More information ›" submenu beside the Docs link.
   */
  group?: "navigate" | "action" | "info"
  /** A page off Avana (the pool on its venue): opens in a new tab. */
  external?: boolean
}

export const ROW_MORE_TRIGGER =
  "ml-3 grid size-8 shrink-0 place-items-center rounded-md text-foreground transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:opacity-70"

const loadPanel = () => import("./row-more-menu-panel").then((mod) => mod.RowMoreMenuPanel)

type Props = {
  items: readonly RowMoreItem[]
  /** The button's name for screen readers. */
  label: string
  className?: string
}

function PlainTrigger({ label, className, onIntent }: Props & { onIntent?: (open: boolean) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="menu"
      data-testid="row-more-menu"
      onPointerEnter={() => onIntent?.(false)}
      onFocus={() => onIntent?.(false)}
      onClick={(event) => {
        event.stopPropagation()
        onIntent?.(true)
      }}
      className={cn(ROW_MORE_TRIGGER, className)}
    >
      <MoreHorizontal className="size-5" strokeWidth={2.25} aria-hidden="true" />
    </button>
  )
}

/**
 * A list row's other actions, as Aave's rows: a "⋯" button beside the row's main button, opening a menu of its pages
 * (View details, Swap, See all markets), then its actions, then "More information ›" (About, Docs). The one pattern on
 * Earn, Borrow, Loop and Portfolio, at every width. Portalled (never cut by the table); Radix gives it Escape, outside
 * click and arrow keys. Radix loads on first hover, focus or click, like the header's menus.
 */
const Panel = dynamic(loadPanel, {
  ssr: false,
  // Same button while the chunk lands (hover already preloaded it, so this is rare).
  loading: () => <PlainTrigger items={[]} label="" />,
})

export function RowMoreMenu(props: Props) {
  // Hover and focus only preload; the swap happens on click, so keyboard focus never lands on a removed button.
  const [opened, setOpened] = useState(false)
  if (props.items.length === 0) return null
  if (!opened) {
    return (
      <PlainTrigger
        {...props}
        onIntent={(open) => {
          void loadPanel()
          if (open) setOpened(true)
        }}
      />
    )
  }
  return <Panel {...props} defaultOpen />
}
