import type { ReactNode } from "react"
import { PhoneFigureCell } from "@/app/components/market-table-primitives"
import type { WindowTier } from "@/app/lib/ui/use-window-tier"

/**
 * `PhoneFigureCell` for a row that knows its window's width tier (`useWindowTier`): it draws the one figure that
 * window shows, the phone's or the table's own, instead of both with CSS hiding one. Both while the tier is null.
 */
export function WindowFigureCell({
  tier,
  phone,
  desktop,
}: {
  tier: WindowTier | null
  phone: ReactNode
  desktop: ReactNode
}) {
  if (tier === null) return <PhoneFigureCell phone={phone} desktop={desktop} />
  return tier === "phone" ? (
    <div className="sm:hidden" data-testid="phone-figure-value">
      {phone}
    </div>
  ) : (
    <div className="max-sm:hidden">{desktop}</div>
  )
}
