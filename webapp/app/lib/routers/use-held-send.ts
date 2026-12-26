"use client"

import { useSyncExternalStore } from "react"
import { currentNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { heldSendOfFollower, heldSendOn, heldSendVersion, subscribeHeldSend, type HeldSend, type SendViewer } from "./held-send"

let account: string | undefined
let watching = false
let accountVersion = 0
const accountListeners = new Set<() => void>()

/** The connected wallet, read once a page has a send to compare it with: the wallet runtime loads only then. */
function watchAccount() {
  if (watching || typeof window === "undefined") return
  watching = true
  void Promise.all([import("wagmi/actions"), import("@/app/lib/web3/web3-provider")])
    .then(([{ getAccount, watchAccount: watch }, { wagmiConfig }]) => {
      const set = (address: string | undefined) => {
        if (address === account) return
        account = address
        accountVersion += 1
        for (const listener of [...accountListeners]) listener()
      }
      set(getAccount(wagmiConfig).address)
      watch(wagmiConfig, { onChange: (next) => set(next.address) })
    })
    .catch(() => {
      // No wallet runtime: sends lock their page for any wallet.
    })
}

const subscribeAccount = (listener: () => void) => {
  accountListeners.add(listener)
  return () => {
    accountListeners.delete(listener)
  }
}

/** The network this page acts on: none (0) on Sandbox, whose actions never reach a chain; unknown without network modes. */
export function viewerChainId(): number | undefined {
  const mode = currentNetworkMode()
  return mode ? (networkModeFor(mode).chainId ?? 0) : undefined
}

/**
 * The send that keeps Confirm locked on this page for this wallet and network, or null. `following` is true while the
 * page's own submit is still running: its send shows once held (past the long wait), even after the page's path changed
 * under it; any other send of this page shows at once.
 */
export function useHeldSendHere(following = false): HeldSend | null {
  useSyncExternalStore(subscribeHeldSend, heldSendVersion, () => 0)
  useSyncExternalStore(subscribeAccount, () => accountVersion, () => 0)
  // The server and the first render know no sends: the stored ones show right after.
  const hydrated = useSyncExternalStore(subscribeAccount, () => true, () => false)
  if (!hydrated) return null
  const page = window.location.pathname
  if (!heldSendOn(page) && !(following && heldSendOfFollower())) return null
  watchAccount()
  const viewer: SendViewer = { account, chainId: viewerChainId() }
  const here = heldSendOn(page, viewer)
  if (!following) return here
  return here?.held ? here : heldSendOfFollower(viewer)
}
