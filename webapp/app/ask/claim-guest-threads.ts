"use client"

import { useCallback, useEffect, useState } from "react"
import { useConvex, useConvexAuth, useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"

type Claim = { guestSubject: string; expiresAt: number; proof: string }

/** A "Not now", kept per wallet and guest: the card does not come back for that pair. */
const DECLINED_KEY = "avana.ask-ai.keep-chats-declined"
const declinedKey = (wallet: string, guestSubject: string) => `${DECLINED_KEY}.${wallet.toLowerCase()}.${guestSubject}`

export function keepChatsDeclined(wallet: string, guestSubject: string): boolean {
  try {
    return window.localStorage.getItem(declinedKey(wallet, guestSubject)) === "1"
  } catch {
    return false
  }
}

function rememberDeclined(wallet: string, guestSubject: string) {
  try {
    window.localStorage.setItem(declinedKey(wallet, guestSubject), "1")
  } catch {
    // Storage blocked (private mode): the card may show again on the next visit.
  }
}

/** The web app's proof that this browser's guest and the signed-in wallet are the same person, or null (no guest, or no claim secret on the server). */
async function readClaim(): Promise<Claim | null> {
  const response = await fetch("/api/ask-ai/claim", { method: "POST", credentials: "same-origin" })
  if (!response.ok) return null
  return ((await response.json()) as { claim: Claim | null }).claim
}

export type GuestChatsOffer = {
  count: number
  keeping: boolean
  keep: () => void
  notNow: () => void
}

/** After sign-in, offers to move the chats this browser asked as a guest to the wallet. Nothing moves until the person says Keep; "Not now" leaves them with the guest. Today's messages already counted on the wallet at sign-in either way. */
export function useGuestChatsOffer(wallet: string | null): GuestChatsOffer | null {
  const convex = useConvex()
  const { isAuthenticated, isLoading } = useConvexAuth()
  const claim = useMutation(api.askAI.claimGuestThreads)
  const [found, setFound] = useState<{ wallet: string; guestSubject: string; count: number } | null>(null)
  const [keeping, setKeeping] = useState(false)

  useEffect(() => {
    if (!wallet || isLoading || !isAuthenticated) return
    let live = true
    void (async () => {
      try {
        const proof = await readClaim()
        if (!live || !proof || keepChatsDeclined(wallet, proof.guestSubject)) return
        const { count } = await convex.query(api.askAI.guestChatCount, proof)
        if (live) setFound(count > 0 ? { wallet, guestSubject: proof.guestSubject, count } : null)
      } catch {
        // Not counted (the page is still signing in as the wallet, or the server cannot prove the guest): no card.
      }
    })()
    return () => {
      live = false
    }
  }, [convex, isAuthenticated, isLoading, wallet])

  const offer = found && found.wallet === wallet ? found : null

  const keep = useCallback(() => {
    if (!offer || keeping) return
    setKeeping(true)
    void (async () => {
      try {
        // A fresh proof: the one the count used may have run out while the card waited.
        const proof = await readClaim()
        if (!proof) throw new Error("No guest chats to keep")
        for (let batch = 0; batch < 20; batch += 1) {
          const result = await claim(proof)
          if (result.done) break
        }
        setFound(null)
      } catch {
        // A failed move leaves the chats with the guest and the card on screen to try again.
      } finally {
        setKeeping(false)
      }
    })()
  }, [claim, keeping, offer])

  const notNow = useCallback(() => {
    if (!offer) return
    rememberDeclined(offer.wallet, offer.guestSubject)
    setFound(null)
  }, [offer])

  return offer ? { count: offer.count, keeping, keep, notNow } : null
}
