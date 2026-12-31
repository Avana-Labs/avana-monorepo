"use client"

import type { HTMLAttributes, ReactNode } from "react"
import {
  ASSET_CELL_GAP_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

export function MarketMobileCard({
  children,
  className,
  clickable = false,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  children: ReactNode
  className?: string
  clickable?: boolean
}) {
  return (
    <div
      className={cn(
        // Use the same solid, rounded surface as Dashboard snapshot cards.
        "rounded-radius-card border-0 bg-card px-4 py-3 shadow-none",
        clickable ? "cursor-pointer" : "",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

/**
 * A phone card's head, the table's asset cell on the same scale: the 32px icon, then two lines, each shared between
 * the asset (left) and the card's figure (right): name and value, caption and the value's caption. Each line splits its
 * own width, so a long caption on the right ("Taux annuel des récompenses") sits beside a short one on the left and
 * never cuts the name above it.
 */
export function MarketMobileCardHeader({
  icon,
  name,
  caption,
  value,
  valueCaption,
  className,
}: {
  icon: ReactNode
  name: ReactNode
  caption?: ReactNode
  value: ReactNode
  valueCaption: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex min-w-0 items-center", ASSET_CELL_GAP_CLASS, className)}>
      <span className="flex shrink-0 items-center">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <span className={cn("block min-w-0 truncate", TABLE_CELL_CLASS)}>{name}</span>
          <span className={cn("shrink-0 text-right", TABLE_CELL_NUMERIC_CLASS)}>{value}</span>
        </div>
        <div className="flex items-start justify-between gap-3">
          <span className={cn("block min-w-0 truncate", TABLE_CAPTION_CLASS)}>{caption}</span>
          <span className={cn("shrink-0 text-right", TABLE_CAPTION_CLASS)}>{valueCaption}</span>
        </div>
      </div>
    </div>
  )
}

export function MarketMobileStatList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("mt-3 divide-y divide-border leading-5", className)}>{children}</dl>
}

export function MarketMobileStatRow({
  label,
  value,
  valueClassName,
}: {
  label: ReactNode
  value: ReactNode
  valueClassName?: string
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-data text-[15px] font-normal tabular-nums whitespace-nowrap",
          valueClassName ?? "text-foreground",
        )}
      >
        {value}
      </dd>
    </div>
  )
}
