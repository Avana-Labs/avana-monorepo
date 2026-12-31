import { brandAsset } from "@/app/lib/brand-assets"
import type { CSSProperties } from "react"
import { localIconSrc } from "@/app/lib/local-asset-icons"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke, type BorrowMarketId } from "@/app/lib/markets/filters"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

export type IdentityTone = {
  tint: string
  darkTint?: string
  text: string
  darkText: string
}

export const IDENTITY_TONES = {
  sandbox: { tint: "#978EFF", text: "#000000", darkText: "#978EFF" },
  ethereum: { tint: "#627EEA", text: "#4A60B2", darkText: "#7B93ED" },
  base: { tint: "#0052FF", text: "#004FF5", darkText: "#578DFF" },
  solana: { tint: "#9945FF", text: "#813AD6", darkText: "#B475FF" },
  avana: { tint: "#978EFF", text: "#000000", darkText: "#978EFF" },
  uniswap: { tint: "#F50DB4", text: "#B80A87", darkText: "#F84CC8" },
  aerodrome: { tint: "#5271FB", text: "#425AC9", darkText: "#768FFC" },
  balancer: { tint: "#1E1E1E", darkTint: "#FFFFFF", text: "#1E1E1E", darkText: "#FFFFFF" },
  curve: { tint: "#CE1001", text: "#C20F01", darkText: "#E16B62" },
  raydium: { tint: "#4537AB", text: "#4537AB", darkText: "#8E85CC" },
  meteora: { tint: "#E45509", text: "#AD4107", darkText: "#E9773A" },
  orca: { tint: "#F9CC5A", text: "#7C662D", darkText: "#F9CC5A" },
  pumpswap: { tint: "#3AA074", text: "#297252", darkText: "#52AB85" },
  neutral: { tint: "#000000", darkTint: "#FFFFFF", text: "#000000", darkText: "#FFFFFF" },
} as const satisfies Record<string, IdentityTone>

export type IdentityToneId = keyof typeof IDENTITY_TONES

/** How much of the tint a chip's background takes over the page, in each theme. */
export const LIGHT_TINT_ALPHA = 0.1
export const DARK_TINT_ALPHA = 0.18

function withAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16)
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`
}

export function identityToneStyle(id: IdentityToneId): CSSProperties {
  const tone: IdentityTone = IDENTITY_TONES[id]
  return {
    "--identity-tint": withAlpha(tone.tint, LIGHT_TINT_ALPHA),
    "--identity-tint-dark": withAlpha(tone.darkTint ?? tone.tint, DARK_TINT_ALPHA),
    "--identity-text": tone.text,
    "--identity-text-dark": tone.darkText,
  } as CSSProperties
}

export function networkToneId(mode: NetworkModeId | null, chainLabel: string): IdentityToneId {
  if (mode === "sandbox") return "sandbox"
  if (mode === "base-sepolia") return "base"
  if (mode === "ethereum-sepolia" || mode === "anvil") return "ethereum"
  const chain = chainLabel.trim().toLowerCase()
  if (chain === "ethereum" || chain === "base" || chain === "solana") return chain
  return "neutral"
}

const DEX_TONES: Record<BorrowMarketId, IdentityToneId> = {
  "uniswap-v2": "uniswap",
  "uniswap-v3": "uniswap",
  "uniswap-v4": "uniswap",
  "aerodrome-slipstream": "aerodrome",
  balancer: "balancer",
  curve: "curve",
  raydium: "raydium",
  meteora: "meteora",
  orca: "orca",
  pumpswap: "pumpswap",
}

export const AVANA_VENUE_LOGO_SRC = brandAsset("/avana-icon-32.png")

export type VenueIdentity = {
  tone: IdentityToneId
  logoSrc: string
  lead: string | null
  text: string
}

export function venueIdentity(label: string): VenueIdentity {
  const venue = borrowMarketForSpoke(label)
  const option = venue ? BORROW_MARKET_OPTIONS.find((entry) => entry.id === venue) : undefined
  const brand = option ? option.label.split(/\s+/)[0]! : "Avana"
  const name = label.trim()
  const rest = name.toLowerCase().startsWith(`${brand.toLowerCase()} `) ? name.slice(brand.length).trim() : ""
  return {
    tone: venue ? DEX_TONES[venue] : "avana",
    logoSrc: option?.iconSrc ? localIconSrc(option.iconSrc) : AVANA_VENUE_LOGO_SRC,
    lead: rest ? brand : null,
    text: rest || name,
  }
}

export function isFeeTierLabel(label: string): boolean {
  return /%\s*$/.test(label)
}
