"use client"

import { useEffect, useRef, useState } from "react"
import { MoreHorizontal } from "@/app/components/icons"
import { cn } from "@/lib/utils"

/** One entry of a row's "more" menu: its translated label, its icon's name in ActionIcon, its page. */
export type RowMoreItem = {
  label: string
  icon: string
  href: string
  /** "action": the row's other actions, first, as the phone's Manage sheet lists them; "navigate": its pages. */
  group?: "navigate" | "action"
  /** A page off Avana (the pool on its venue): opens in a new tab, marked with ↗. */
  external?: boolean
}

/** The product's page on avana.cc, the menu's closing "More information" link (Josue, 22 Dec: straight to the site). */
export const PRODUCT_INFO_LINKS = {
  earn: "https://avana.cc/lend",
  borrow: "https://avana.cc/borrow",
  loop: "https://avana.cc/multiply",
  home: "https://avana.cc",
} as const
export type RowMoreProduct = keyof typeof PRODUCT_INFO_LINKS

export const ROW_MORE_TRIGGER =
  "ml-3 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-hover data-[state=open]:text-foreground"

const loadPanel = () => import("./row-more-menu-panel").then((mod) => mod.RowMoreMenuPanel)
type PanelComponent = Awaited<ReturnType<typeof loadPanel>>

type Props = {
  items: readonly RowMoreItem[]
  /** The button's name for screen readers. */
  label: string
  /** Which avana.cc page "More information" opens. */
  product?: RowMoreProduct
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
      <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden="true" />
    </button>
  )
}

/**
 * A list row's other actions: a "⋯" button beside the row's main button, opening a menu of the row's other actions
 * (as the phone's Manage sheet), its pages (View details, Swap), and "More information ↗", the product's page on
 * avana.cc in one click. The one pattern on
 * Earn, Borrow, Loop and Portfolio, at every width. Portalled (never cut by the table); Radix gives it Escape, outside
 * click and arrow keys. Radix loads on first hover, focus or click, like the header's menus.
 */
export function RowMoreMenu(props: Props) {
  // Hover and focus only preload; the swap happens on click, so keyboard focus never lands on a removed button. The
  // named button stays until the menu has loaded, so the first click always opens it (S7-39); if the load fails, the
  // next click tries again.
  const [Panel, setPanel] = useState<PanelComponent | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  if (props.items.length === 0) return null
  if (!Panel) {
    return (
      <PlainTrigger
        {...props}
        onIntent={(open) => {
          loadPanel().then(
            (panel) => {
              if (open && mounted.current) setPanel(() => panel)
            },
            () => undefined,
          )
        }}
      />
    )
  }
  return <Panel {...props} defaultOpen />
}
