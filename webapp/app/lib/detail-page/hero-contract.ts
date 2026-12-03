import { getAddress, isAddress, zeroAddress } from "viem"
import { isSafeExternalUrl } from "@/app/lib/safe-links"
import { isBase58Address, solscanAccountAddress } from "@/app/lib/detail-page/contract-address"

/**
 * The contract a detail hero shows: a checksummed EVM address or a Solana base58 address, and its explorer page, when
 * known.
 */
export type HeroContract = {
  address: `0x${string}` | string
  explorerHref: string | null
}

/** A contract row from services/convex (`contractAddresses.list*Addresses`), read from the release manifest. */
type ContractRow = {
  address: string
  label: string
  href: string
  /** The row's slot: vault, token, riskManager or oracleRouter (`aboutContracts.ts`). */
  salt?: string
  isSynthetic?: boolean
}

/** The contract each detail hero shows: a market's vault (else its token), or an asset's token. */
export type HeroContractLabel = "Pool" | "Token"

const HERO_SLOTS: Record<HeroContractLabel, readonly string[]> = {
  Pool: ["vault", "token"],
  Token: ["token"],
}

/**
 * The hero contract from the services/convex contract rows, or null when there is no address. A real row wins. A
 * Sandbox market has only simulated rows (`isSynthetic`, the addresses its About section lists): the hero shows that
 * address too, so every detail page has its contract chip, but with no explorer link, since no chain has it. An EVM
 * address is checksummed and its explorer link is kept only when it is an https URL whose path ends in
 * `/address/<that address>`. A Solana (base58) address keeps a Solscan `/account/<that address>` link.
 */
export function heroContractFromRows(
  rows: readonly ContractRow[] | null | undefined,
  label: HeroContractLabel,
): HeroContract | null {
  const pick = (candidates: readonly ContractRow[]) =>
    HERO_SLOTS[label].map((slot) => candidates.find((candidate) => candidate.salt === slot)).find(Boolean)
  const all = rows ?? []
  const row = pick(all.filter((candidate) => candidate.isSynthetic !== true)) ?? pick(all)
  if (!row) return null
  const simulated = row.isSynthetic === true
  if (isBase58Address(row.address)) {
    return { address: row.address, explorerHref: simulated ? null : solscanAccountHref(row.href, row.address) }
  }
  if (!isAddress(row.address, { strict: false })) return null
  const address = getAddress(row.address)
  if (address === zeroAddress) return null
  return { address, explorerHref: simulated ? null : explorerAddressHref(row.href, address) }
}

function solscanAccountHref(href: string, address: string): string | null {
  if (!isSafeExternalUrl(href) || solscanAccountAddress(href) !== address) return null
  const url = new URL(href)
  return `${url.origin}/account/${address}${url.search}`
}

function explorerAddressHref(href: string, address: `0x${string}`): string | null {
  if (!isSafeExternalUrl(href)) return null
  const url = new URL(href)
  const match = url.pathname.match(/^(.*)\/address\/(0x[0-9a-fA-F]{40})\/?$/)
  if (!match || match[2].toLowerCase() !== address.toLowerCase()) return null
  return `${url.origin}${match[1]}/address/${address}`
}
