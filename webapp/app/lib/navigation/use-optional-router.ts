"use client"

import * as navigation from "next/navigation"

/**
 * The App Router, or null where there is none (a unit test's partial `next/navigation` mock). For optional work only,
 * such as intent prefetch: a missing router must never break the component that asks.
 */
export function useOptionalRouter(): Pick<ReturnType<typeof navigation.useRouter>, "prefetch"> | null {
  try {
    return navigation.useRouter()
  } catch {
    return null
  }
}
