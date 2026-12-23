import { getAddress, isAddress } from "viem"

/**
 * The one short form every address takes on the app (T15): EIP-55 checksum case, the first six characters, one "…",
 * the last four ("0x717F…5bB7"). A string that is not an EVM address (a hash, a base58 account) keeps its own case.
 * Anything already short stays whole. `head` is only for the account panel's shorter heading ("0x11…0000", 5 Dec).
 */
export function shortAddress(address: string, head = 6): string {
  const value = address.trim()
  if (value.length <= 12) return value
  const shown = isAddress(value, { strict: false }) ? getAddress(value) : value
  return `${shown.slice(0, head)}…${shown.slice(-4)}`
}
