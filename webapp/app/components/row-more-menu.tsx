"use client"

import { useEffect, useRef, useState } from "react"
import { MoreHorizontal } from "@/app/components/icons"
import { FitLine } from "@/app/lib/ui/fit-line"
import { cn } from "@/lib/utils"

export type RowMoreItem = {
  label: string
  icon: string
  href: string
  group?: "navigate" | "action"
  external?: boolean
}

export const PRODUCT_INFO_LINKS = {
  earn: "https://avana.cc/earn",
  borrow: "https://avana.cc/borrow",
  loop: "https://avana.cc/leverage",
  home: "https://avana.cc",
} as const
export type RowMoreProduct = keyof typeof PRODUCT_INFO_LINKS

export const ROW_MORE_TRIGGER =
  "ms-3 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-hover data-[state=open]:text-foreground"

const loadPanel = () => import("./row-more-menu-panel").then((mod) => mod.RowMoreMenuPanel)
type PanelComponent = Awaited<ReturnType<typeof loadPanel>>

type Props = {
  items: readonly RowMoreItem[]
  label: string
  product?: RowMoreProduct
  className?: string
  /** A worded trigger ("⋯ Manage", as the phone's bar) in place of the bare ⋯ circle; `className` is then its whole look. */
  text?: string
}

export function rowMoreTriggerClass(text: string | undefined, className: string | undefined): string {
  return text ? cn(className) : cn(ROW_MORE_TRIGGER, className)
}

function PlainTrigger({ label, className, text, onIntent }: Props & { onIntent?: (open: boolean) => void }) {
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
      className={rowMoreTriggerClass(text, className)}
    >
      <MoreHorizontal className={text ? "size-3.5" : "size-4"} strokeWidth={1.5} aria-hidden="true" />
      {text ? <FitLine className="min-w-0">{text}</FitLine> : null}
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
