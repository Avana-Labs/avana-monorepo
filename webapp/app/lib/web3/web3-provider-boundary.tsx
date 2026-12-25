"use client"

import dynamic from "next/dynamic"
import type { ReactNode } from "react"
import { loadWeb3Module, useWalletGate } from "@/app/lib/web3/wallet-gate"

/** It is deliberately NOT an ancestor of `children`: wrapping the app and switching the wrapper on later remounted the entire tree (header, auth gate, Convex provider, page) seconds after first paint. */
const LazyWeb3Runtime = dynamic(() => loadWeb3Module().then((m) => m.Web3Runtime), { ssr: false })

export function Web3ProviderBoundary({ children }: { children: ReactNode }) {
  const { active } = useWalletGate()
  return (
    <>
      {children}
      {active ? <LazyWeb3Runtime /> : null}
    </>
  )
}
