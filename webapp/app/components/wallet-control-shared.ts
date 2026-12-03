import { cn } from "@/lib/utils"

/**
 * Wagmi-free presentation helpers shared by the idle and mounted wallet controls. Kept in
 * its own module (no connectkit/wagmi imports) so importing it never drags the wallet SDK
 * onto the critical path.
 */

export type WalletControlSize = "mobile" | "desktop"

/** The pre-connect label: "Connect" in the compact desktop header, "Get Started" on phones. Looked up, then translated. */
export const WALLET_CTA_LABEL: Record<WalletControlSize, string> = { mobile: "Get Started", desktop: "Connect" }

/**
 * The wallet control's one width (H16), shared by every state: Connect (Get Started on phones), Sign in, Wrong network,
 * the connected wallet's avatar, short address and chevron, and the Sandbox's chip. So the header never moves when a
 * wallet connects. 136px holds the 20px avatar, a 13px "0x1234…abcd" and the chevron; the phone header, whose 320px
 * screens have less room, compacts both to 124px below 640px.
 */
export const WALLET_TRIGGER_WIDTH: Record<WalletControlSize, string> = {
  desktop: "w-[136px]",
  mobile: "w-[124px] sm:w-[136px]",
}

/** Deterministic two-stop gradient identicon derived from the wallet address. */
export function walletGradient(address: string): string {
  let h = 0
  for (let i = 0; i < address.length; i++) h = (Math.imul(h, 31) + address.charCodeAt(i)) | 0
  const a = Math.abs(h) % 360
  const b = (a + 90) % 360
  return `linear-gradient(135deg, hsl(${a} 75% 58%), hsl(${b} 75% 48%))`
}

/** 0x1234…abcd — matches ConnectKit's truncatedAddress so the idle/mounted pills align. */
export function truncateAddress(address: string): string {
  return address.length > 10 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address
}

/** Shared button footprints so every wallet state (and translated label) keeps the same size: WALLET_TRIGGER_WIDTH. */
export function walletButtonClasses(size: WalletControlSize) {
  const width = WALLET_TRIGGER_WIDTH[size]
  const base = cn(
    size === "mobile"
      ? "inline-flex h-9 shrink-0 items-center justify-center truncate rounded-full px-3 text-[14px] font-normal transition-colors sm:px-4"
      : "inline-flex h-8 shrink-0 items-center justify-center truncate rounded-md px-3 font-sans text-[14px] font-normal transition-colors",
    width,
  )
  // The pre-connect CTA ("Get Started" / "Connect" / "Sign in") uses a contrasting foreground on the brand
  // treatment, as tall as the header's icon buttons and as wide as the connected wallet that replaces it.
  const brandBase = cn(
    size === "mobile"
      ? "inline-flex h-9 shrink-0 items-center justify-center truncate whitespace-nowrap rounded-full px-3 text-[14px] font-normal transition-colors"
      : "inline-flex h-8 shrink-0 items-center justify-center truncate whitespace-nowrap rounded-md px-3 font-sans text-[13px] font-medium transition-colors",
    width,
  )
  // A connected wallet (H16): its avatar, short address and a small chevron, with no box or border, turning Avana
  // cyan on hover and while its account panel is open, as the header's icon buttons do. It ends where the Connect
  // button ends, and the rare address wider than the control truncates.
  const account = cn(
    size === "mobile"
      ? "group/account inline-flex h-9 shrink-0 items-center justify-end gap-1 rounded-md text-[13px] font-normal text-foreground outline-none transition-colors hover:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:text-brand"
      : "group/account inline-flex h-8 shrink-0 items-center justify-end gap-1.5 rounded-md font-sans text-[13px] font-normal text-foreground outline-none transition-colors hover:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:text-brand",
    width,
  )
  return {
    base,
    brand: cn(brandBase, "bg-brand text-brand-foreground hover:bg-brand/90"),
    // The Sandbox's chip: its avatar, "Sandbox" and the chevron in a thin frame, at the wallet control's width.
    chip: cn(base, "group/account gap-1.5 border border-border bg-transparent text-foreground hover:bg-surface-inset"),
    pill: account,
  }
}
