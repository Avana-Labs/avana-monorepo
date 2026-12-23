/**
 * Contract addresses the detail pages show: EVM (`0x` + 40 hex) and Solana (base58 public keys, 32 to 44 characters
 * from the Bitcoin alphabet, which has no 0, O, I or l).
 */

import { shortAddress } from "@/app/lib/short-address"

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function isEvmAddress(value: string | null | undefined): value is `0x${string}` {
  return typeof value === "string" && EVM_ADDRESS.test(value)
}

export function isBase58Address(value: string | null | undefined): value is string {
  return typeof value === "string" && BASE58_ADDRESS.test(value)
}

function hostOf(href: string): string {
  try {
    return new URL(href).hostname
  } catch {
    return ""
  }
}

/** True for an https link on Solscan (solscan.io or a subdomain). */
export function isSolscanUrl(href: string | null | undefined): boolean {
  if (!href) return false
  return /(^|\.)solscan\.io$/.test(hostOf(href))
}

/** The base58 account in a Solscan link (`https://solscan.io/account/<base58>`), else null. */
export function solscanAccountAddress(href: string | null | undefined): string | null {
  if (!href || !isSolscanUrl(href)) return null
  let pathname: string
  try {
    pathname = new URL(href).pathname
  } catch {
    return null
  }
  const account = pathname.match(/^\/account\/([^/]+)\/?$/)?.[1] ?? null
  return isBase58Address(account) ? account : null
}

/**
 * The short form a chip or hero line shows: EVM reads "0x23e6…4020" in checksum case (shortAddress); a base58
 * address reads "7xKX…9fQa" (first four, last four).
 */
export function shortContractAddress(address: string): string {
  if (isBase58Address(address) && !isEvmAddress(address)) return `${address.slice(0, 4)}…${address.slice(-4)}`
  return shortAddress(address)
}
