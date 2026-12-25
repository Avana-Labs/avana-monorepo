"use client"

import { installMarketAddresses, type MarketAddressEntry } from "./book"

/** Puts the chain's market addresses in this tab's book while the page renders, before any link below it is written. */
export function MarketAddressesInstaller({ entries }: { entries: readonly MarketAddressEntry[] }) {
  installMarketAddresses(entries)
  return null
}
