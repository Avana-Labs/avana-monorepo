"use client"

import type { ReactNode } from "react"
import { Check } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export type PickerMenuOption<K extends string> = { id: K; label: string }

/**
 * A small pick-one menu in the app's own dropdown (C47, Josue 7 Dec 2026: the phone's native picker did not match the
 * UI): the trigger the caller draws, then the options in the site's popover, the active one checked. Used by the phone
 * tables' switchable figure and the phone chart's range.
 */
export function PickerMenu<K extends string>({
  options,
  value,
  onChange,
  label,
  trigger,
  triggerClassName,
  testId,
  align = "end",
}: {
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
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={label}
        // A row or header under the trigger opens its own page or sorts: the menu keeps the tap to itself.
        onClick={(event) => event.stopPropagation()}
        className={cn(
          "inline-flex cursor-pointer items-center outline-none focus-visible:ring-2 focus-visible:ring-ring",
          triggerClassName,
        )}
        data-testid={testId}
      >
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-[10rem]" onClick={(event) => event.stopPropagation()}>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            onSelect={() => onChange(option.id)}
            className={cn("justify-between gap-4", option.id === value && "text-foreground")}
            data-active={option.id === value || undefined}
          >
            <span className="truncate">{option.label}</span>
            {option.id === value ? <Check aria-hidden className="text-brand" /> : <span aria-hidden className="size-3.5" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
