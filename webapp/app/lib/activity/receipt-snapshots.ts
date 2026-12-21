"use client"

import { useCallback, useSyncExternalStore } from "react"
import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"

/**
 * The receipt each action showed when it finished, by its hash, so its Activity row opens the very same receipt
 * (/transactions/[hash]): the title, the token icons and the rows the action itself wrote, which no stored row
 * carries (a Loop's debt added and borrow APR, a Withdraw's earnings). Kept in this browser; a receipt opened elsewhere
 * is rebuilt from the stored transaction in the same layout.
 */
export type RememberedReceipt = Omit<TransactionReceiptData, "animate" | "hashHref" | "hashExternal">

const STORAGE_KEY = "avana:receipts"
const MAX_RECEIPTS = 100

type Stored = Record<string, RememberedReceipt & { savedAt: number }>

const EMPTY: Readonly<Stored> = Object.freeze({})
let cache: Readonly<Stored> | null = null
const listeners = new Set<() => void>()

/** A mined hash in any case is one transaction; a simulated `sim-…` hash is kept as written. */
function receiptKey(hash: string) {
  return /^0x[0-9a-fA-F]+$/.test(hash) ? hash.toLowerCase() : hash
}

function read(): Readonly<Stored> {
  if (cache) return cache
  if (typeof window === "undefined") return EMPTY
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as unknown
    cache = parsed && typeof parsed === "object" ? (parsed as Stored) : EMPTY
  } catch {
    cache = EMPTY
  }
  return cache
}

function notify() {
  for (const listener of listeners) listener()
}

/** Remembers the receipt an action showed. Best effort: storage may be full or blocked. */
export function rememberReceipt(hash: string, data: TransactionReceiptData): void {
  if (typeof window === "undefined" || !hash) return
  const key = receiptKey(hash)
  const { animate: _animate, hashHref: _hashHref, hashExternal: _hashExternal, ...receipt } = data
  const current = read()
  const prior = current[key]
  if (prior) {
    const { savedAt: _savedAt, ...priorReceipt } = prior
    if (JSON.stringify(priorReceipt) === JSON.stringify(receipt)) return
  }
  const entries = Object.entries({ ...current, [key]: { ...receipt, savedAt: Date.now() } })
    .sort((a, b) => (b[1].savedAt ?? 0) - (a[1].savedAt ?? 0))
    .slice(0, MAX_RECEIPTS)
  cache = Object.fromEntries(entries)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  } catch {
    // Kept in memory for this tab.
  }
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return
    cache = null
    listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** The receipt this browser showed for `hash`, if it did; re-renders when one is remembered (here or in another tab). */
export function useRememberedReceipt(hash: string): RememberedReceipt | null {
  const receipts = useSyncExternalStore(subscribe, read, () => EMPTY)
  const stored = hash ? receipts[receiptKey(hash)] : undefined
  if (!stored) return null
  const { savedAt: _savedAt, ...receipt } = stored
  return receipt
}

/** The USD amount of the receipt this browser showed for a hash: an in-flight Activity row's figure. */
export function useRememberedReceiptUsd(): (hash: string) => number | undefined {
  const receipts = useSyncExternalStore(subscribe, read, () => EMPTY)
  return useCallback(
    (hash: string) => {
      const usd = receipts[receiptKey(hash)]?.amountUsd
      return typeof usd === "number" && Number.isFinite(usd) && usd !== 0 ? Math.abs(usd) : undefined
    },
    [receipts],
  )
}

/** Test hook: forget every remembered receipt. */
export function resetRememberedReceiptsForTests(): void {
  cache = null
  if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY)
  notify()
}
