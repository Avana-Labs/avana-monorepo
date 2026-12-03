import * as React from "react"
import type { ReactNode } from "react"

/**
 * Animates a page in and out on navigation with the browser's View Transitions.
 *
 * Every page wraps its content in this boundary. A navigation that carries the `nav-forward` or
 * `nav-back` type (list → detail, detail → list) slides; every other navigation, including the
 * reveal after a `loading.tsx` skeleton, swaps at once, so real data replaces the skeleton in a
 * single frame (the Uniswap pattern). `default="none"` keeps in-page updates still.
 * Browsers without View Transitions, and reduced motion (globals.css), swap the page at once.
 *
 * `ViewTransition` comes from the React that the App Router bundles. The workspace's own React
 * (tests, React 18 types) does not export it, so the boundary then renders its children as is.
 */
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
