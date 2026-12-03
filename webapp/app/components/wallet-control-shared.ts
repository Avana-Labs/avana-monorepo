import { cn } from "@/lib/utils"

/**
 * Wagmi-free presentation helpers shared by the idle and mounted wallet controls. Kept in
 * its own module (no connectkit/wagmi imports) so importing it never drags the wallet SDK
 * onto the critical path.
 */

export type WalletControlSize = "mobile" | "desktop"

/** The pre-connect label: "Connect" in the compact desktop header, "Get Started" on phones. Looked up, then translated. */
export const WALLET_CTA_LABEL: Record<WalletControlSize, string> = { mobile: "Get Started", desktop: "Connect" }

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

/** Shared button footprints so every wallet state (and translated label) keeps the same size. */
export function walletButtonClasses(size: WalletControlSize) {
  const base =
    size === "mobile"
      ? "inline-flex h-9 w-[124px] items-center justify-center truncate rounded-full px-3 text-[14px] font-normal transition-colors sm:w-[136px] sm:px-4"
      : "inline-flex h-8 w-[112px] shrink-0 items-center justify-center truncate rounded-md px-3 font-sans text-[14px] font-normal transition-colors xl:w-[136px]"
  // The pre-connect CTA ("Get Started" / "Connect" / "Sign in") uses a contrasting foreground on the brand
  // treatment. On desktop it is as tall as the header's icon buttons and as wide as its label (H15); the
  // header reserves the wallet control's width around it (WalletControl), so a state change never moves
  // the icon buttons beside it. Mobile hugs its label too.
  const brandBase =
    size === "mobile"
      ? "inline-flex h-9 min-w-[96px] items-center justify-center whitespace-nowrap rounded-full px-4 text-[14px] font-normal transition-colors"
      : "inline-flex h-8 max-w-full shrink-0 items-center justify-center truncate whitespace-nowrap rounded-md px-3 font-sans text-[13px] font-medium transition-colors"
  // A connected wallet (H15): its avatar and short address, with no box or border, turning Avana cyan on
  // hover and while its account panel is open, as the header's icon buttons do. As wide as the address: the
  // desktop header reserves the control's width (WalletControl), and the rare address wider than it truncates.
  const account =
    size === "mobile"
      ? "inline-flex h-9 max-w-[140px] shrink-0 items-center gap-2 rounded-md text-[14px] font-normal text-foreground outline-none transition-colors hover:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:text-brand"
      : "inline-flex h-8 max-w-full shrink-0 items-center gap-1.5 rounded-md font-sans text-[13px] font-normal text-foreground outline-none transition-colors hover:text-brand focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:text-brand"
  return {
    base,
    brand: cn(brandBase, "bg-brand text-brand-foreground hover:bg-brand/90"),
    // The Sandbox's chip: its avatar and "Sandbox" in a thin frame, at the wallet control's full width.
    chip: cn(base, "gap-2 border border-border bg-transparent text-foreground hover:bg-surface-inset"),
    pill: account,
  }
}
