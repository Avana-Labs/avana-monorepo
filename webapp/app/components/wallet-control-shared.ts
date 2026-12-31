import { shortAddress } from "@/app/lib/short-address"
import { cn } from "@/lib/utils"

/** Wagmi-free presentation helpers shared by the idle and mounted wallet controls. Kept in its own module (no connectkit/wagmi imports) so importing it never drags the wallet SDK onto the critical path. */

export type WalletControlSize = "mobile" | "desktop"

export const WALLET_CTA_LABEL: Record<WalletControlSize, string> = { mobile: "Get Started", desktop: "Get Started" }

/** The wallet control's width cap, shared by every state: Connect (Get Started on phones), Sign in, Wrong network, the connected wallet's avatar, short address and chevron. The Sandbox's desktop chip carries words, not an address: it has no cap, shows whole on one line where the row has room, and takes two lines where it does not. */
export const WALLET_TRIGGER_WIDTH: Record<WalletControlSize, string> = {
  desktop: "max-w-[160px]",
  mobile: "max-w-[124px] sm:max-w-[160px]",
}

function addressRandom(address: string): () => number {
  let h = 0x811c9dc5
  for (const char of address.toLowerCase()) h = Math.imul(h ^ char.charCodeAt(0), 0x01000193)
  return () => {
    h ^= h << 13
    h ^= h >>> 17
    h ^= h << 5
    return ((h >>> 0) % 10000) / 10000
  }
}

const AVATAR_PIXELS = ["#978EFF", "#BAB7FF", "#6F63E8", "#D6D3FF", "#A99FFF", "#8579FF"] as const
const AVATAR_ACCENTS = ["#FFB547", "#7C5CFF", "#FF6B8A", "#2BD99F"] as const

function towardWhite(hex: string, share: number): string {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16)
    return Math.round(value + (255 - value) * share)
      .toString(16)
      .padStart(2, "0")
  }
  return `#${channel(1)}${channel(3)}${channel(5)}`
}

export type AvatarPixel = { x: number; y: number; light: string; dark: string }

/** The wallet's avatar ("Pixel"): a mirrored 5×5 figure of square pixels drawn from the address, with no tile, card or circle round it, so the figure itself is the avatar. */
export function walletAvatarPixels(address: string): AvatarPixel[] {
  const random = addressRandom(address)
  const base = AVATAR_PIXELS[Math.floor(random() * AVATAR_PIXELS.length)]!
  const accent = AVATAR_ACCENTS[Math.floor(random() * AVATAR_ACCENTS.length)]!
  // Some wallets carry no accent, some a few: one more way two figures differ.
  const accentFrom = 0.8 + random() * 0.18
  const pixels: AvatarPixel[] = []
  for (let y = 0; y < 5; y++) {
    for (let col = 0; col < 3; col++) {
      const roll = random()
      if (roll < 0.45) continue
      const colour = roll > accentFrom ? accent : base
      const look = { light: colour, dark: colour === accent ? towardWhite(accent, 0.25) : towardWhite(base, 0.7) }
      pixels.push({ x: col, y, ...look })
      if (col < 2) pixels.push({ x: 4 - col, y, ...look })
    }
  }
  // A figure with almost nothing in it reads as broken: fill the spine so every wallet shows a shape.
  if (pixels.length < 6) for (let y = 0; y < 5; y++) pixels.push({ x: 2, y, light: base, dark: towardWhite(base, 0.7) })
  return pixels
}

/** 0x1234…abcd — matches ConnectKit's truncatedAddress so the idle/mounted pills align. */
export function truncateAddress(address: string): string {
  return shortAddress(address)
}

/** The desktop wallet slot's least width: the Sandbox chip's and the Get Started button's, so one never shifts the header against the other. */
export const WALLET_SLOT_MIN = "min-w-[120px]"

export const WALLET_CTA_BUTTON = { variant: "outline", size: "sm" } as const

export function walletButtonClasses(size: WalletControlSize) {
  const width = WALLET_TRIGGER_WIDTH[size]
  const base = cn(
    size === "mobile"
      ? "inline-flex h-9 shrink-0 items-center justify-center truncate rounded-full px-3 text-[14px] font-normal transition-colors sm:px-4"
      : "inline-flex h-8 shrink-0 items-center justify-center truncate rounded-md px-3 font-sans text-[14px] font-normal transition-colors",
    width,
  )
  // The pre-connect CTA ("Get Started" / "Sign in"): the shared Button's own gray secondary look (WALLET_CTA_BUTTON), made fuller: 36px tall, 14px medium words, on phones and desktop alike.
  // On desktop it is at least as wide as the Sandbox chip, so switching networks never moves the header's icons.
  const cta = cn(
    "h-9 shrink-0 truncate !rounded-full px-4 text-[14px] font-medium",
    size === "mobile" ? "max-[359px]:px-3 max-[359px]:text-[13px]" : WALLET_SLOT_MIN,
    width,
  )
  // On a phone a signed-in wallet (and the Sandbox's) is its avatar alone in a round frame, like the header's other round buttons (header B); the account panel names it.
  const avatarOnly =
    "group/account inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:bg-hover"
  // It ends where the Connect button ends, and the rare address wider than the control truncates.
  const account = cn(
    size === "mobile"
      ? "group/account inline-flex h-9 shrink-0 items-center justify-end gap-1 rounded-md text-[13px] font-normal text-foreground outline-none transition-colors hover:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:text-brand"
      : "group/account inline-flex h-8 shrink-0 items-center justify-end gap-1.5 rounded-md font-sans text-[13px] font-normal text-foreground outline-none transition-colors hover:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:text-brand",
    width,
  )
  return {
    base,
    cta,
    // Hover (and an open panel) lays the light gray surface hover behind it, never purple, in both themes.
    chip:
      size === "mobile"
        ? avatarOnly
        : cn(
            "group/account inline-flex h-8 items-center justify-end gap-1.5 rounded-md px-2 font-sans text-[13px] font-normal",
            "text-foreground outline-none transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:bg-surface-hover",
          ),
    pill: size === "mobile" ? avatarOnly : account,
  }
}
