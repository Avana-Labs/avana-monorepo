"use client"

import * as navigation from "next/navigation"
import { readActionAddress } from "./action-words"

const noSegment = (): string | null => null
/** The route's segment under the root layout; none where a test's stand-in for next/navigation leaves it out. */
const useRootSegment: () => string | null = (() => {
  try {
    return navigation.useSelectedLayoutSegment ?? noSegment
  } catch {
    return noSegment
  }
})()

/**
 * Whether the page drawn is an action's: the action route serves it, also at a market page's address with `?action=`
 * (and Swap at `/?action=swap`), which the pathname alone does not tell. Read from a component the root layout draws.
 */
export function useOnActionPage(): boolean {
  const pathname = navigation.usePathname() ?? ""
  const segment = useRootSegment()
  return segment === "actions" || pathname.startsWith("/actions/") || readActionAddress(pathname) !== null
}
