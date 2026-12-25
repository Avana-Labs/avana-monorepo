"use client"

import { startTransition, useCallback, useState, type Dispatch, type SetStateAction } from "react"

export function useActionStage<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>] {
  const [stage, setStageNow] = useState<S>(initial)
  const setStage = useCallback<Dispatch<SetStateAction<S>>>((next) => {
    startTransition(() => setStageNow(next))
  }, [])
  return [stage, setStage]
}
