"use client"

import { Check } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { PICKER_TRIGGER_CLASS, type PickerMenuProps } from "./picker-menu"

/**
 * The PickerMenu once its code has loaded: the Radix dropdown, in the site's popover, the active option checked.
 * `initialOpen` mounts it open, for the tap that loaded it.
 */
export function PickerMenuRadix<K extends string>({
  options,
  value,
  onChange,
  label,
  trigger,
  triggerClassName,
  testId,
  align = "end",
  initialOpen = false,
}: PickerMenuProps<K> & { initialOpen?: boolean }) {
  return (
    <DropdownMenu modal={false} defaultOpen={initialOpen}>
      <DropdownMenuTrigger
        aria-label={label}
        // A row or header under the trigger opens its own page or sorts: the menu keeps the tap to itself.
        onClick={(event) => event.stopPropagation()}
        className={cn(PICKER_TRIGGER_CLASS, triggerClassName)}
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
