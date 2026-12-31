import type { ReactNode } from "react"
import { withMutedCents } from "@/app/components/charts/hero-balance-display"

/** A currency figure's cents in grey; a compact one ("$123.46M") has no cents, so it stays one colour. */
export function withFigureCents(text: string): ReactNode {
  return /\p{Nd}[KMBT]/u.test(text) ? text : withMutedCents(text)
}
