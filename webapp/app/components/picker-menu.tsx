"use client"

import { useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export type PickerMenuOption<K extends string> = { id: K; label: string }

export type PickerMenuProps<K extends string> = {
  options: readonly PickerMenuOption<K>[]
  value: K
  onChange: (value: K) => void
  label: string
  trigger: ReactNode
  triggerClassName?: string
  testId?: string
  align?: "start" | "end"
}

export const PICKER_TRIGGER_CLASS =
  "inline-flex cursor-pointer items-center outline-none focus-visible:ring-2 focus-visible:ring-ring"

type RadixMenu = typeof import("./picker-menu-radix").PickerMenuRadix
let radixMenu: RadixMenu | null = null
let radixLoad: Promise<RadixMenu> | null = null

export function preloadPickerMenu(): Promise<RadixMenu> {
  radixLoad ??= import("./picker-menu-radix").then((mod) => (radixMenu = mod.PickerMenuRadix))
  return radixLoad
}

export function forgetPickerMenuForTests(): void {
  radixMenu = null
  radixLoad = null
}

export function PickerMenu<K extends string>(props: PickerMenuProps<K>) {
  const [openOnLoad, setOpenOnLoad] = useState(false)
  const [, setLoaded] = useState(false)
  const Radix = radixMenu
  if (Radix) return <Radix {...props} initialOpen={openOnLoad} />
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-haspopup="menu"
      aria-expanded={false}
      className={cn(PICKER_TRIGGER_CLASS, props.triggerClassName)}
      data-testid={props.testId}
      onPointerEnter={() => void preloadPickerMenu()}
      onFocus={() => void preloadPickerMenu()}
      onClick={(event) => {
        event.stopPropagation()
        setOpenOnLoad(true)
        void preloadPickerMenu().then(() => setLoaded(true))
      }}
    >
      {props.trigger}
    </button>
  )
}
