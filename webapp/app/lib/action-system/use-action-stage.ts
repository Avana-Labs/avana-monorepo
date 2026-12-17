"use client"

import { startTransition, useCallback, useState, type Dispatch, type SetStateAction } from "react"

/**
 * An action flow's step (configure → review → processing → success), switched in a transition.
 * The review, pending and receipt steps are `next/dynamic` (React.lazy): their first render suspends
 * for a tick even when the chunk is already loaded. Outside a transition React hides the whole page
 * (display: none) for that tick — the flash between steps. In a transition it keeps the current step
 * on screen until the next one is ready.
 */
export function useActionStage<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>] {
  const [stage, setStageNow] = useState<S>(initial)
  const setStage = useCallback<Dispatch<SetStateAction<S>>>((next) => {
    startTransition(() => setStageNow(next))
  }, [])
  return [stage, setStage]
}
