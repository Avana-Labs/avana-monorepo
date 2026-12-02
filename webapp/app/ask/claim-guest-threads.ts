"use client"

import { useEffect } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"

type Claim = { guestSubject: string; expiresAt: number; proof: string }

/** Wallets whose guest threads were already claimed in this tab. */
const claimed = new Set<string>()

/**
 * After sign-in, moves the threads this browser asked as a guest to the wallet, so they stay in the thread list
 * instead of disappearing. The server route proves the guest cookie and the wallet session belong together; Convex
 * moves the rows in bounded batches until it reports done.
 */
export function useClaimGuestThreads(wallet: string | null) {
  const claim = useMutation(api.askAI.claimGuestThreads)
  useEffect(() => {
    if (!wallet || claimed.has(wallet)) return
    claimed.add(wallet)
    void (async () => {
      try {
        const response = await fetch("/api/ask-ai/claim", { method: "POST", credentials: "same-origin" })
        if (!response.ok) return
        const { claim: proof } = (await response.json()) as { claim: Claim | null }
        if (!proof) return
        for (let batch = 0; batch < 20; batch += 1) {
          const result = await claim(proof)
          if (result.done) break
        }
      } catch {
        // A failed claim leaves the guest threads where they are; the next sign-in tries again.
        claimed.delete(wallet)
      }
    })()
  }, [claim, wallet])
}
