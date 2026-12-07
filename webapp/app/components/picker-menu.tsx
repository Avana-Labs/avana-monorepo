"use client"

import { useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export type PickerMenuOption<K extends string> = { id: K; label: string }

export type PickerMenuProps<K extends string> = {
  options: readonly PickerMenuOption<K>[]
  value: K
  onChange: (value: K) => void
  /** The trigger's accessible name ("Time range", "Figure shown"). */
  label: string
  /** What the trigger shows: the active option and a chevron. */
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

/** Loads the Radix menu once; every PickerMenu renders it directly from then on. */
export function preloadPickerMenu(): Promise<RadixMenu> {
  radixLoad ??= import("./picker-menu-radix").then((mod) => (radixMenu = mod.PickerMenuRadix))
  return radixLoad
}

/** Tests only: back to the not-yet-loaded state, to drive the plain trigger. */
export function forgetPickerMenuForTests(): void {
  radixMenu = null
  radixLoad = null
}

/**
 * A small pick-one menu in the app's own dropdown (C47, Josue 7 Dec 2026: the phone's native picker did not match the
 * UI). Used by the phone tables' switchable figure and the phone chart's range. Until first use it is a plain trigger,
 * so the Radix dropdown stays out of every table page's first load (it added 27 KiB gzip to each, 7 Dec): hover or
 * focus loads it, a tap mounts it open. Once loaded, it renders straight away.
 */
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
