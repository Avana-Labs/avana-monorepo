"use client"

import { memo, useState } from "react"
import { EnhancedGraph } from "@/app/components/enhanced-graph"
import type { BorrowAssetVisual } from "@/app/lib/data/borrow-domain"
import { TOKEN_ICON_TABLE_PX } from "@/app/lib/token-icon-sizes"
import { cn } from "@/lib/utils"
import { localIconSrc } from "@/app/lib/local-asset-icons"

type TokenBubbleSize = "xs" | "sm" | "md" | "table" | "lg" | "xl"

const BUBBLE_DIMENSIONS: Record<TokenBubbleSize, { box: string; text: string; px: number }> = {
  xs: { box: "size-4", text: "text-[7px]", px: 16 },
  sm: { box: "size-5", text: "text-[8px]", px: 20 },
  md: { box: "size-7", text: "text-[9px]", px: 28 },
  table: { box: "size-12", text: "text-[12px]", px: TOKEN_ICON_TABLE_PX },
  lg: { box: "size-9", text: "text-[10px]", px: 36 },
  xl: { box: "size-11", text: "text-[11px]", px: 44 },
}

export function TokenBubble({
  visual,
  size = "sm",
  className,
  ring = true,
  eager = false,
}: {
  visual: BorrowAssetVisual
  size?: TokenBubbleSize
  className?: string
  ring?: boolean
  eager?: boolean
}) {
  const { box, text, px } = BUBBLE_DIMENSIONS[size]
  const [imgFailed, setImgFailed] = useState(false)
  const showIcon = Boolean(visual.iconUrl) && !imgFailed
  // Stock icons are edge-to-edge while coin PNGs carry ~9% transparent margin, so an
  // unscaled stock icon reads ~10% larger beside them — inset it to match.
  const isStockIcon = typeof visual.iconUrl === "string" && visual.iconUrl.includes("/stock-Icons/")

  return (
    <span
      className={cn(
        // Round even around a bare icon, so any ring or background a caller adds to an overlapped pair is a circle,
        // never a square box (TokenIcon does the same).
        "relative inline-flex shrink-0 items-center justify-center rounded-full font-medium",
        box,
        // A real token icon renders bare — no plate, background, ring or clip.
        // Only the initials fallback keeps the colored avatar circle.
        showIcon
          ? null
          : cn("overflow-hidden", ring && "ring-2 ring-background", visual.bgClass, visual.textClass, text),
        className,
      )}
    >
      {showIcon ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local icon already at its size: the optimizer adds a request for nothing
        <img
          src={localIconSrc(visual.iconUrl as string)}
          alt={visual.symbol}
          width={px}
          height={px}
          className={cn("h-full w-full object-contain", isStockIcon && "scale-[0.91]")}
          // In the same frame as its row, not one later: the file is small and shared by every place that draws the token.
          decoding="sync"
          fetchPriority={eager ? "high" : undefined}
          onError={() => setImgFailed(true)}
        />
      ) : (
        visual.shortLabel
      )}
    </span>
  )
}

export function TokenPairCell({
  visuals,
  name,
  subtitle,
  size = "sm",
  subtitleTruncate = true,
}: {
  visuals: [BorrowAssetVisual, BorrowAssetVisual]
  name: string
  subtitle?: string
  size?: "sm" | "md" | "lg"
  /** Truncate the subtitle to a single line with an ellipsis. Off = let short labels show in full. */
  subtitleTruncate?: boolean
}) {
  const bubbleSize: TokenBubbleSize = size === "lg" ? "xl" : size === "md" ? "table" : "sm"
  const offset = size === "lg" ? "-ml-3" : size === "md" ? "-ml-2.5" : "-ml-2"
  const nameCls =
    size === "lg"
      ? "text-[15px] font-normal tracking-normal"
      : size === "md"
        ? "text-[15px] font-normal tracking-normal"
        : "text-[13px] font-medium"
  const subtitleCls = size === "lg" ? "text-[12px]" : "text-[13px] font-normal tracking-normal"
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="flex shrink-0 items-center">
        <TokenBubble visual={visuals[0]} size={bubbleSize} />
        <TokenBubble visual={visuals[1]} size={bubbleSize} className={offset} />
      </div>
      <div className="min-w-0">
        {/* One line: a pair name wrapping to two lines breaks the table's 72px row rhythm. */}
        <div className={cn("truncate leading-tight text-foreground dark:text-white", nameCls)}>{name}</div>
        {subtitle ? (
          <div className={cn("mt-0.5 text-muted-foreground", subtitleTruncate && "truncate", subtitleCls)}>
            {subtitle}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export const TrendSpark = memo(function TrendSpark({
  isPositive,
  seed,
  values,
  width = 64,
  height = 24,
}: {
  isPositive: boolean
  seed: string
  values?: number[]
  width?: number
  height?: number
}) {
  return (
    <div style={{ width, height }} className="shrink-0">
      <EnhancedGraph isPositive={isPositive} seed={seed} values={values} points={14} height={height} />
    </div>
  )
})

export function HfNumber({
  value,
  tone,
  size = "md",
}: {
  value: string
  tone: string
  size?: "sm" | "md" | "lg" | "table"
}) {
  const textSize =
    size === "lg" ? "text-[20px]" : size === "sm" ? "text-[11px]" : size === "table" ? "text-[15px]" : "text-[13px]"
  const weight = size === "table" ? "font-normal" : "font-medium"
  return <span className={cn("font-data tabular-nums", weight, textSize, tone)}>{value}</span>
}
