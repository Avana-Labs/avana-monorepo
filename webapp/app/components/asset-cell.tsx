import type { ReactNode } from "react"
import {
  ASSET_CELL_CAPTION_CLASS,
  ASSET_CELL_GAP_CLASS,
  ASSET_CELL_NAME_CLASS,
  ASSET_PAIR_OVERLAP_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * Every table's asset cell (DS1, the Loop table's): the 32px icon (one token, or an overlapped pair for an LP), then
 * two lines.
 *
 * - Primary line: the token's name or the pair ("USD Coin", "WETH / USDC"), 15px in the foreground colour.
 * - Secondary line: a 13px muted caption that says what the asset is, never a figure with a column of its own:
 *   a token's symbol, a pool's protocol and fee tier, or, where a row's risk has no column, its collateral factor
 *   ("73% CF"). A position (Portfolio) captions its balance or kind the same way.
 *
 * Spans only, so the cell can sit inside a link or a button. Callers wrap the icon and name in their own MorphPart.
 */
export function AssetCell({
  icon,
  name,
  caption,
  className,
  nameClassName,
  captionClassName,
  fullName = false,
  wrap = false,
}: {
  icon: ReactNode
  name: ReactNode
  caption?: ReactNode
  className?: string
  nameClassName?: string
  captionClassName?: string
  /** Keep the name whole on one line, never cut with an ellipsis: its column sizes to it (a detail page's tables). */
  fullName?: boolean
  /**
   * Never stack a third line (Josue, 22 Dec 2026): the name and the caption each keep to one line. The market lists size
   * their asset column so both show whole; a column too narrow for one cuts it with an ellipsis, never a wrap.
   */
  wrap?: boolean
}) {
  const nameClass = wrap
    ? cn("block truncate", TABLE_CELL_CLASS)
    : fullName
      ? cn("block whitespace-nowrap", TABLE_CELL_CLASS)
      : ASSET_CELL_NAME_CLASS
  const captionClass = wrap ? cn("block truncate", TABLE_CAPTION_CLASS) : ASSET_CELL_CAPTION_CLASS
  return (
    <span className={cn("flex min-w-0 items-center", ASSET_CELL_GAP_CLASS, className)}>
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="min-w-0">
        <span className={cn(nameClass, nameClassName)}>
          {name}
        </span>
        {caption != null && caption !== "" ? (
          <span className={cn(captionClass, captionClassName)}>{caption}</span>
        ) : null}
      </span>
    </span>
  )
}

/** An LP's two icons, the second overlapping the first by 8px and drawn over it (the Loop table's pair). */
export function AssetPairIcons({ first, second }: { first: ReactNode; second: ReactNode }) {
  return (
    <>
      <span className="flex">{first}</span>
      <span className={cn("flex", ASSET_PAIR_OVERLAP_CLASS)}>{second}</span>
    </>
  )
}
