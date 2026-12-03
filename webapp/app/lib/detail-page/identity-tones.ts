import type { CSSProperties } from "react"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke, type BorrowMarketId } from "@/app/lib/markets/filters"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

/**
 * The identity row's colours, one map for every detail page (Borrow market, Borrow asset, Lend, Loop) and their loading
 * shell. A network or venue chip is a light tint of its brand colour, 10% in the light theme and 18% in the dark one,
 * with its name in that colour, darkened or lightened until it reads at WCAG AA (4.5:1) on the tint
 * (`__tests__/identity-tones.test.ts` checks every pair). The fee tier and address chips stay neutral.
 */
export type IdentityTone = {
  /** The brand colour the chip is tinted with. */
  tint: string
  /** The dark theme's tint when it is not the brand colour: Balancer's black mark turns white there. */
  darkTint?: string
  /** The name's colour on the light theme's tint. */
  text: string
  /** The name's colour on the dark theme's tint. */
  darkText: string
}

export const IDENTITY_TONES = {
  // Networks: the Sandbox in Avana cyan, Ethereum indigo, Base blue, Solana purple.
  sandbox: { tint: "#01AAD0", text: "#016E87", darkText: "#01AAD0" },
  ethereum: { tint: "#627EEA", text: "#4A60B2", darkText: "#7B93ED" },
  base: { tint: "#0052FF", text: "#004FF5", darkText: "#578DFF" },
  solana: { tint: "#9945FF", text: "#813AD6", darkText: "#B475FF" },
  // Venues, in their logo's colour; Avana's own (a Hub, Earn, the Sandbox's Loop) in Avana cyan.
  avana: { tint: "#01AAD0", text: "#016E87", darkText: "#01AAD0" },
  uniswap: { tint: "#F50DB4", text: "#B80A87", darkText: "#F84CC8" },
  aerodrome: { tint: "#5271FB", text: "#425AC9", darkText: "#768FFC" },
  balancer: { tint: "#1E1E1E", darkTint: "#FFFFFF", text: "#1E1E1E", darkText: "#FFFFFF" },
  curve: { tint: "#CE1001", text: "#C20F01", darkText: "#E16B62" },
  raydium: { tint: "#4537AB", text: "#4537AB", darkText: "#8E85CC" },
  meteora: { tint: "#E45509", text: "#AD4107", darkText: "#E9773A" },
  orca: { tint: "#F9CC5A", text: "#7C662D", darkText: "#F9CC5A" },
  pumpswap: { tint: "#3AA074", text: "#297252", darkText: "#52AB85" },
  // A chip whose network or venue is not known yet (the loading shell): plain grey.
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

/** The CSS variables a toned chip reads (IDENTITY_TONED_CHIP_CLASS): its tint and its text colour in each theme. */
export function identityToneStyle(id: IdentityToneId): CSSProperties {
  const tone: IdentityTone = IDENTITY_TONES[id]
  return {
    "--identity-tint": withAlpha(tone.tint, LIGHT_TINT_ALPHA),
    "--identity-tint-dark": withAlpha(tone.darkTint ?? tone.tint, DARK_TINT_ALPHA),
    "--identity-text": tone.text,
    "--identity-text-dark": tone.darkText,
  } as CSSProperties
}

/**
 * The network chip's colour: the Sandbox's, or the chain's of a chain mode; with network modes off, the market's chain
 * ("Ethereum", "Base", "Solana"). Grey when neither is known.
 */
export function networkToneId(mode: NetworkModeId | null, chainLabel: string): IdentityToneId {
  if (mode === "sandbox") return "sandbox"
  if (mode === "base-sepolia") return "base"
  if (mode === "ethereum-sepolia" || mode === "anvil") return "ethereum"
  const chain = chainLabel.trim().toLowerCase()
  if (chain === "ethereum" || chain === "base" || chain === "solana") return chain
  return "neutral"
}

/** The colour of each DEX the app lists (BORROW_MARKET_OPTIONS). */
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

/** Avana's mark, for a venue of Avana's own. */
export const AVANA_VENUE_LOGO_SRC = "/avana-icon-32.png"

/** The venue logo's box in a chip, in CSS pixels. */
const LOGO_PX = 14

export type VenueIdentity = {
  tone: IdentityToneId
  /** The venue's logo: the DEX's mark the market filters show, or Avana's. */
  logoSrc: string
  /** The brand name the logo stands for when the chip leaves it out of its text ("Uniswap"); read out, not shown. */
  lead: string | null
  /** The chip's text after the logo: the label without its brand name ("v3 Stable"), or the whole label. */
  text: string
}

/**
 * A venue chip's identity, from its label: a DEX the app lists (`borrowMarketForSpoke`, as the market filters and
 * Portfolio 2 read it) has its logo and colour, and any other venue is one of Avana's own (a Hub, Earn, the Sandbox's
 * Loop), with Avana's. The logo stands for the brand name, so "Uniswap v3 Stable" writes "v3 Stable".
 */
export function venueIdentity(label: string): VenueIdentity {
  const venue = borrowMarketForSpoke(label)
  const option = venue ? BORROW_MARKET_OPTIONS.find((entry) => entry.id === venue) : undefined
  const brand = option ? option.label.split(/\s+/)[0]! : "Avana"
  const name = label.trim()
  const rest = name.toLowerCase().startsWith(`${brand.toLowerCase()} `) ? name.slice(brand.length).trim() : ""
  return {
    tone: venue ? DEX_TONES[venue] : "avana",
    logoSrc: option?.iconSrc ? sizedLocalIconSrc(option.iconSrc, LOGO_PX) : AVANA_VENUE_LOGO_SRC,
    lead: rest ? brand : null,
    text: rest || name,
  }
}

/** A fee tier ("0.05%"): a neutral chip, not a venue. */
export function isFeeTierLabel(label: string): boolean {
  return /%\s*$/.test(label)
}
