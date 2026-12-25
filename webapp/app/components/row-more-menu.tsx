"use client"

import { useEffect, useRef, useState } from "react"
import { MoreHorizontal } from "@/app/components/icons"
import { cn } from "@/lib/utils"

export type RowMoreItem = {
  label: string
  icon: string
  href: string
  group?: "navigate" | "action"
  external?: boolean
}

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
  label: string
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

/** Portalled (never cut by the table); Radix gives it Escape, outside click and arrow keys. */
export function RowMoreMenu(props: Props) {
  // Hover and focus only preload; the swap happens on click, so keyboard focus never lands on a removed button.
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
