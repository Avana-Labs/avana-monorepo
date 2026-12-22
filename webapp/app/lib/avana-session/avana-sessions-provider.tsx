"use client"

import type { useBorrowSession } from "@/app/lib/borrow-system/use-borrow-session"
import type { useLendSession } from "@/app/lib/lend-system/use-lend-session"
import type { useLoopSession } from "@/app/lib/loop-system/use-loop-session"
import type { useSwapSession } from "@/app/lib/swap-system/use-swap-session"

/*
 * The product sessions' types and hooks. The provider that runs them on a chain is `chain-sessions-provider.tsx`: kept
 * here, it brought the chain sessions, viem and the protocol ABIs into every page that only reads which wallet it shows.
 */

export type BorrowSession = ReturnType<typeof useBorrowSession>
export type LendSession = ReturnType<typeof useLendSession>
export type SwapSession = ReturnType<typeof useSwapSession>
export type LoopSession = ReturnType<typeof useLoopSession>

export type AvanaSessions = {
  walletId: string
  walletAddress: string
  borrow: BorrowSession
  lend: LendSession
  swap: SwapSession
  loop: LoopSession
}

export type AvanaIdentity = Pick<AvanaSessions, "walletId" | "walletAddress">

export {
  useAvanaIdentity,
  useAvanaSessions,
  useBorrowSessionContext,
  useBorrowSessionContextOptional,
  useLendSessionContext,
  useLoopSessionContext,
  useLoopSessionContextOptional,
  useOptionalAvanaSessions,
  useSwapSessionContext,
} from "./avana-sessions-context"
