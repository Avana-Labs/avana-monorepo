"use client"

import { useCallback, useEffect, useRef } from "react"
import type { WalletControlSize } from "@/app/components/wallet-control-shared"

/** How long an open account panel may wait for the wallet SDK's control to replace the header's own. */
const CARRY_MS = 8_000
const carriedUntil = new Map<WalletControlSize, number>()

export function carryAccountPanel(size: WalletControlSize): void {
  carriedUntil.set(size, Date.now() + CARRY_MS)
}

export function accountPanelCarried(size: WalletControlSize): boolean {
  return (carriedUntil.get(size) ?? 0) > Date.now()
}

/**
 * The wallet SDK swaps the header's account control for its own a few seconds into a visit: a panel open at that moment
 * opens again on the new one instead of closing by itself. Returns the change handler to use, so a panel that closes as
 * its control goes (Log out) is not carried.
 */
export function useCarriedAccountPanel(
  size: WalletControlSize,
  open: boolean,
  onOpenChange: (open: boolean) => void,
): (open: boolean) => void {
  const wanted = useRef(open)
  useEffect(() => {
    wanted.current = open
    carriedUntil.delete(size)
  }, [open, size])
  useEffect(
    () => () => {
      if (wanted.current) carryAccountPanel(size)
    },
    [size],
  )
  return useCallback(
    (next: boolean) => {
      wanted.current = next
      onOpenChange(next)
    },
    [onOpenChange],
  )
}
