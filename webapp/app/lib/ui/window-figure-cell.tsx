import type { ReactNode } from "react"
import { PhoneFigureCell } from "@/app/components/market-table-primitives"
import type { WindowTier } from "@/app/lib/ui/use-window-tier"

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
