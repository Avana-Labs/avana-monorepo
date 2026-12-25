import * as React from "react"
import type { ReactNode } from "react"

type TransitionClass = string
type TransitionClassPerType = { default: TransitionClass } & Record<string, TransitionClass>

type ViewTransitionProps = {
  children?: ReactNode
  enter?: TransitionClass | TransitionClassPerType
  exit?: TransitionClass | TransitionClassPerType
  default?: TransitionClass
}

function Passthrough({ children }: ViewTransitionProps) {
  return <>{children}</>
}

const ViewTransition =
  ((React as unknown as { ViewTransition?: React.ComponentType<ViewTransitionProps> }).ViewTransition ??
    Passthrough)

export const NAV_FORWARD = "nav-forward"
export const NAV_BACK = "nav-back"

const ENTER = { [NAV_FORWARD]: "nav-forward", [NAV_BACK]: "nav-back", default: "none" }
const EXIT = { [NAV_FORWARD]: "nav-forward", [NAV_BACK]: "nav-back", default: "none" }

export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter={ENTER} exit={EXIT} default="none">
      {children}
    </ViewTransition>
  )
}
