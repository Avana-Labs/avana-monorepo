import { ChevronDown } from "@/app/components/icons"
import { cn } from "@/lib/utils"

// One token/pool pill for every Trade tab (Swap, Borrow, Repay, Loop) and /swap.
// Empty and clickable: brand fill with "Select token", like Uniswap's. Empty but
// locked (pick a pool first): quiet grey. Picked: token icon + ticker on the raised surface.
const PILL_BASE =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full text-[15px] font-medium leading-5 transition-colors max-[360px]:self-end"

export function assetPillClass({ empty, locked = false }: { empty: boolean; locked?: boolean }) {
  if (!empty) return cn(PILL_BASE, "border border-border bg-surface-raised pl-1.5 pr-2 text-foreground hover:bg-surface-hover")
  if (locked) return cn(PILL_BASE, "border border-border bg-surface-inset pl-3.5 pr-2.5 text-muted-foreground")
  return cn(PILL_BASE, "bg-brand pl-3.5 pr-2.5 text-white hover:bg-brand/90")
}

export function PillChevron({ onBrand = false }: { onBrand?: boolean }) {
  return <ChevronDown aria-hidden className={cn("size-4 shrink-0", onBrand ? "text-white" : "text-muted-foreground")} />
}
