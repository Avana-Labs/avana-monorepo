"use client"

import { useSyncExternalStore } from "react"

const never = () => () => undefined

/** False on the server and while its page hydrates; true from the first render of a page opened by a click. */
export const useHasMounted = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  )
