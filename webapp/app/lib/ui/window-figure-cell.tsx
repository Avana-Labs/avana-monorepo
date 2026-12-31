import type { ReactNode } from "react"
import type { WindowTier } from "@/app/lib/ui/use-window-tier"

/**
 * A figure cell that once showed, on a phone, the figure its header's menu picked. Phones now show every figure column
 * and slide the table under its locked name, so every width shows the column's own figure (`desktop`).
 */
export function WindowFigureCell({
  desktop,
}: {
  tier?: WindowTier | null
  phone?: ReactNode
  desktop: ReactNode
}) {
  return <>{desktop}</>
}
