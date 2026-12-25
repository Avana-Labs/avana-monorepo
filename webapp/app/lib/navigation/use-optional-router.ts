"use client"

import * as navigation from "next/navigation"

/** The App Router, or null where there is none (a unit test's partial `next/navigation` mock). */
export function useOptionalRouter(): Pick<ReturnType<typeof navigation.useRouter>, "prefetch"> | null {
  try {
    return navigation.useRouter()
  } catch {
    return null
  }
}
