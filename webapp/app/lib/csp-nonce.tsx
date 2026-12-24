"use client"

import { createContext, useContext, type ReactNode } from "react"

/**
 * The request's CSP nonce (proxy.ts, read by the root layout from `x-nonce`), for a client component's own inline
 * `<script>`: the strict policy (`'nonce-…' 'strict-dynamic'`) blocks one without it, and logged an error on every
 * /ask load (QA 24 Dec: the greeting script in ask-ai-skeleton).
 */
const CspNonceContext = createContext<string | undefined>(undefined)

export function CspNonceProvider({ nonce, children }: { nonce: string | undefined; children: ReactNode }) {
  return <CspNonceContext.Provider value={nonce}>{children}</CspNonceContext.Provider>
}

export function useCspNonce(): string | undefined {
  return useContext(CspNonceContext)
}
