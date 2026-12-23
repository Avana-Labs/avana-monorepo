"use client"

import { useState } from "react"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { TOKEN_ICON_TABLE_PX } from "@/app/lib/token-icon-sizes"
import { cn } from "@/lib/utils"

const ICON_SIZES = {
  sm: { box: "size-7", text: "text-[9px]", px: 28, container: "h-7 w-[46px]", offset: "left-[18px]" },
  // Asset-selector pill icon: 32px single / overlapping pair. Sits inside the
  // fixed-height pill without driving its height.
  pill: { box: "size-6", text: "text-[9px]", px: 24, container: "h-6 w-[40px]", offset: "left-4" },
  md: { box: "size-12", text: "text-[12px]", px: TOKEN_ICON_TABLE_PX, container: "h-12 w-[72px]", offset: "left-6" },
} as const

function ActionTokenIconBase({
  symbol,
  size = "md",
  className,
}: {
  symbol: string
  size?: keyof typeof ICON_SIZES
  className?: string
}) {
  const icon = getTokenIconMeta(symbol)
  const { box, text, px } = ICON_SIZES[size]
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  // No asset picked yet: the default label is the literal word "Asset". Render a neutral
  // placeholder glyph instead of slicing it to the first three letters ("Ass").
  const isPlaceholder = !symbol || /^asset$/i.test(symbol.trim())
  const fallbackLabel = isPlaceholder
    ? "?"
    : symbol.includes("/")
      ? symbol
          .split("/")
          .map((part) => part.trim().slice(0, 1))
          .join("")
          .slice(0, 2)
      : symbol.slice(0, 3)

  // Avana's own points are no listed token: they carry the app's mark (S7-74).
  if (symbol === "AVA") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- tiny local icon at a fixed box: the image optimizer adds a request for nothing.
      <img src="/avana-icon-64.png" alt="" className={cn(box, "object-contain dark:brightness-0 dark:invert", className)} />
    )
  }

  const src = icon.iconUrl && !isPlaceholder ? sizedLocalIconSrc(icon.iconUrl, px) : null
  if (src && failedSrc !== src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a pre-sized local token icon (sizedLocalIconSrc): the optimizer adds a request for nothing.
      <img
        src={src}
        alt=""
        className={cn(box, "object-contain", className)}
        // An icon that fails to load falls back to the token's letters below, never an empty space in the pill.
        onError={() => setFailedSrc(src)}
      />
    )
  }

  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-full font-semibold",
        box,
        text,
        isPlaceholder ? "bg-muted text-muted-foreground" : icon.bgClass,
        isPlaceholder ? undefined : icon.textClass,
        className,
      )}
      aria-hidden={isPlaceholder ? true : undefined}
    >
      {fallbackLabel}
    </span>
  )
}

export function ActionTokenIcon({
  symbol,
  size = "md",
  className,
}: {
  symbol: string
  size?: keyof typeof ICON_SIZES
  className?: string
}) {
  return <ActionTokenIconBase symbol={symbol} size={size} className={className} />
}

export function ActionTokenPairIcon({
  collateralSymbol,
  borrowSymbol,
  size = "sm",
  className,
}: {
  collateralSymbol: string
  borrowSymbol: string
  size?: keyof typeof ICON_SIZES
  className?: string
}) {
  const { container, offset } = ICON_SIZES[size]

  return (
    // `isolate` keeps the front icon's z-10 inside the pair, so it never draws over a sticky bar (Ask AI's composer).
    <span className={cn("relative isolate inline-flex shrink-0 items-center", container, className)} aria-hidden>
      <ActionTokenIconBase symbol={collateralSymbol} size={size} className="absolute left-0 top-0 z-10" />
      <ActionTokenIconBase symbol={borrowSymbol} size={size} className={cn("absolute top-0", offset)} />
    </span>
  )
}
