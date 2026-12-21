"use client"

import type { SIWEConfig } from "connectkit"
import { TARGET_CHAIN_ID } from "@/app/lib/web3/target-chain"
import { buildSiweMessage } from "./message"
import { getSiweSession, parkSiweSession, resumeSiweSession, setSiweSession } from "./auth-store"

/**
 * ConnectKit SIWE configuration. This unifies wallet connection and Sign-In With
 * Ethereum into a single ConnectKit flow: the modal connects the wallet, prompts the
 * SIWE signature, and only then reports "signed in". It is wired to the app's existing
 * SIWE endpoints establish an HttpOnly browser session. Convex access tokens are
 * minted on demand and retained only in memory.
 */
/** Reads the wallet connected now (wagmi); set by the wallet runtime, which owns the wagmi config. */
let readConnectedWallet: () => string | undefined = () => undefined

export function setConnectedWalletReader(read: () => string | undefined): void {
  readConnectedWallet = read
}

async function fetchNonce(): Promise<string> {
  const res = await fetch("/api/siwe/nonce", { cache: "no-store" })
  if (!res.ok) throw new Error("Could not get a sign-in nonce.")
  const { nonce } = (await res.json()) as { nonce: string }
  return nonce
}

/** Stands in for a nonce while the wallet is signed in; the message then asks for its own. */
const NONCE_WHEN_NEEDED = "when-needed"

export const siweConfig: SIWEConfig = {
  // ConnectKit asks for a nonce on every page and every 5 minutes, signed in or not. A signed-in wallet signs nothing,
  // so it gets one only if it is asked to sign in again (S7-109).
  getNonce: async () => (getSiweSession() ? NONCE_WHEN_NEEDED : fetchNonce()),

  // ConnectKit awaits this, though its type says a plain string.
  createMessage: (async ({ nonce, address, chainId }: Parameters<SIWEConfig["createMessage"]>[0]) =>
    buildSiweMessage({
      address,
      domain: window.location.host,
      uri: window.location.origin,
      nonce: nonce === NONCE_WHEN_NEEDED ? await fetchNonce() : nonce,
      issuedAt: new Date().toISOString(),
      chainId,
    })) as unknown as SIWEConfig["createMessage"],

  verifyMessage: async ({ message, signature }) => {
    const res = await fetch("/api/siwe/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, signature }),
    })
    if (!res.ok) return false
    const { wallet } = (await res.json()) as { wallet: string }
    setSiweSession(wallet)
    return true
  },

  // ConnectKit polls this to know whether the wallet is already signed in. The root
  // layout hydrates this non-secret wallet metadata from the HttpOnly session.
  getSession: async () => {
    // After a disconnect the server session stays (#40): reconnecting the same wallet reads it back instead of asking
    // to sign again. ConnectKit also asks right after a disconnect and every 5 minutes, so it is read back only for the
    // wallet connected now; with none connected the page stays signed out.
    const session = getSiweSession() ?? (await resumeSiweSession(readConnectedWallet()))
    if (!session?.wallet) return null
    return { address: session.wallet as `0x${string}`, chainId: TARGET_CHAIN_ID }
  },

  // A wallet disconnect keeps the sign-in until it expires (#40); Log out in the account panel ends it.
  signOut: async () => {
    parkSiweSession()
    return true
  },
}
