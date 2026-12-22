"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import { ArrowRight, X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode, useNetworkSwitch } from "@/app/lib/network-mode/client"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { tryTestnetName, useConnectAfterSwitch, useTryRealTestnet } from "@/app/lib/network-mode/try-testnet"
import { dismissLeftOpenWalletRequest, subscribeWalletRequestLeftOpen, walletRequestLeftOpen } from "@/app/lib/routers/wallet-steps"
import { cn } from "@/lib/utils"

/** The notice's text for a mode, or null for a mode that needs none (the local Anvil chain). */
export function networkNoticeText(mode: NetworkModeId, t: (key: string) => string): string | null {
  if (mode === "sandbox") return t("You're in Sandbox. All activity is simulated.")
  if (mode === "ethereum-sepolia" || mode === "base-sepolia") {
    return t("You're on {network}. Testnet tokens have no real value.").replace("{network}", networkModeFor(mode).label)
  }
  return null
}

// Whether the notice is showing. It starts shown, so every page load (and the server render) carries it;
// a network switch that lands shows it again, and its close button or Escape hides it. Only the browser
// changes this value, so the server always renders the page-load state.
let noticeVisible = true
const noticeListeners = new Set<() => void>()

function setNoticeVisible(next: boolean) {
  if (noticeVisible === next) return
  noticeVisible = next
  for (const listener of noticeListeners) listener()
}

function subscribeNotice(listener: () => void) {
  noticeListeners.add(listener)
  return () => {
    noticeListeners.delete(listener)
  }
}

/** Shows the current mode's notice again (a network switch that landed). */
export function showNetworkNotice() {
  setNoticeVisible(true)
}

/** Hides the notice until the next page load or network switch. */
export function dismissNetworkNotice() {
  setNoticeVisible(false)
}

function useNetworkNoticeVisible(): boolean {
  return useSyncExternalStore(
    subscribeNotice,
    () => noticeVisible,
    () => true,
  )
}

/**
 * "You're in Sandbox. All activity is simulated." / "You're on Ethereum Sepolia. Testnet tokens have
 * no real value." A slim strip in the page flow under the header, so it takes its own space and never
 * covers a heading, breadcrumb or button. Its close button (or Escape) dismisses it; a tap elsewhere
 * does not, since the strip leaving would move the page under that tap.
 */
export function NetworkNotice({
  mode,
  onDismiss,
  onTryTestnet,
}: {
  mode: NetworkModeId
  onDismiss: () => void
  /** Sandbox only: switch to Ethereum Sepolia, the real testnet, and open the wallet's connect. */
  onTryTestnet?: (() => void) | null
}) {
  const { t } = useTranslation()
  const text = networkNoticeText(mode, t)

  useEffect(() => {
    if (!text) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // Escape closes whatever is open (Settings, the language menu, the account panel, search, a picker), not the
      // strip under it. Radix layers mark the Escape they used with preventDefault before they unmount, so by the time
      // it reaches the window their element may already be gone; the selector catches layers that do not.
      if (event.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]')) return
      // Escape in a text field clears or leaves the field.
      const focused = document.activeElement
      if (focused instanceof HTMLElement && focused.closest('input, textarea, select, [contenteditable="true"], [role="combobox"]')) return
      onDismiss()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onDismiss, text])

  if (!text) return null
  return (
    <div
      data-testid="network-notice"
      className="border-b border-border bg-muted/50 px-4 py-1.5 sm:px-6 dark:border-white/12"
    >
      {/* The text and its link wrap together; the close button keeps its own place beside them, never a line of its
          own (S7-126). */}
      <div className="mx-auto flex max-w-[1152px] items-center justify-center gap-x-3">
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 max-sm:flex-1 max-sm:pl-7">
          <span role="status" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
            {text}
          </span>
          {mode === "sandbox" && onTryTestnet ? (
            <button
              type="button"
              onClick={onTryTestnet}
              data-testid="network-notice-try-testnet"
              className="tap-area-y relative inline-flex min-h-7 items-center gap-1 rounded-full px-1.5 text-[13px] font-semibold leading-5 text-brand underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* Names the network the button opens, Ethereum Sepolia, by its short name. */}
              {t("Try the real testnet on {network}").replace("{network}", tryTestnetName() ?? "")}
              <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("Dismiss")}
          className="tap-area relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  )
}

/**
 * "A transaction is still waiting in your wallet." A strip in the notice's place after a network switch or a log out
 * that left a request on the wallet's screen, where it can still be confirmed (checks 113, 114). It leaves when the
 * wallet answers, or with its close button.
 */
export function OpenWalletRequestNotice() {
  const { t } = useTranslation()
  return (
    <div data-testid="open-wallet-request-notice" className="border-b border-border bg-warning/10 px-4 py-1.5 sm:px-6 dark:border-white/12">
      <div className="mx-auto flex max-w-[1152px] items-center justify-center gap-x-3">
        <span role="alert" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
          {t("A transaction is still waiting in your wallet. Confirm or reject it there.")}
        </span>
        <button
          type="button"
          onClick={dismissLeftOpenWalletRequest}
          aria-label={t("Dismiss")}
          className="tap-area relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  )
}

/**
 * Where the notice sits: in the site chrome, right under the header. It shows on each page load and stays through a
 * switch: the strip keeps its place and its text changes to the destination's at once (a short fade), so the page
 * under it never jumps while the new mode loads.
 */
/** The Ask AI page, where no network notice is shown. */
export function isAskAIPath(pathname: string): boolean {
  return pathname === "/ask" || pathname.startsWith("/ask/")
}

export function NetworkNoticeSlot({
  fullScreenFlow = false,
  connectAfterSwitch = true,
}: {
  fullScreenFlow?: boolean
  /** False for a second slot on the page (Ask AI's phone one), so one switch opens one wallet connect. */
  connectAfterSwitch?: boolean
} = {}) {
  const { t } = useTranslation()
  const pathname = usePathname() ?? ""
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const visible = useNetworkNoticeVisible()
  const tryRealTestnet = useTryRealTestnet()
  useConnectAfterSwitch(connectAfterSwitch)
  const shown = pending?.target ?? mode
  // Only a switch fades the text in. The page-load notice paints with the page: fading it in from opacity 0 kept it
  // out of the Largest Contentful Paint until after hydration, and it is the largest text on a phone (QA F-046,
  // mobile LCP 4.2–7.4 s).
  const [pageLoadMode] = useState(shown)
  const fade = pending !== null || shown !== pageLoadMode
  // One slot per page carries the wallet warning (the one that also opens the connect).
  const leftOpen = useSyncExternalStore(subscribeWalletRequestLeftOpen, walletRequestLeftOpen, () => false)
  const walletNotice = leftOpen && connectAfterSwitch ? <OpenWalletRequestNotice /> : null
  if (!shown) return walletNotice
  // A closed notice leaves its place empty from md up (Josue, 22 Dec): the strip fades out and the page stays where it
  // was, so closing it never lifts everything under it. Phones give the room back.
  const dismissed = !visible && !pending
  // Ask AI keeps its own full-height layout: the right panel's Environment section already names the network.
  if (isAskAIPath(pathname)) return walletNotice
  // Under the notice every page starts its first line at the same distance, Umbrella's (64px with the page's own top
  // padding). Swap keeps its own layout, and Ask's chat fills the screen.
  const spaced = networkNoticeText(shown, t) !== null && pathname !== "/swap" && !pathname.startsWith("/ask")
  // MB3: below md the market lists (Earn, Borrow, Loop) open on their hero figures, which read as floating ~60px under
  // the strip; there the gap is 16px, and the page's own 24px top padding makes 40px. From md every page keeps 64px.
  const listPage = /^\/(lend|borrow|loop)\/?$/.test(pathname)
  return (
    <>
      {walletNotice}
      <div
      key={shown}
      // An action flow is full screen below lg with its own "Step 2 of 4" header, which the strip sat above (MB6):
      // there the strip steps aside, and comes back from lg where the flow sits under the site header.
      className={cn(
        // From md the strip's place stays pinned under the header while the page scrolls, shown or closed (Josue, 22
        // Dec): a closed strip leaves an invisible band there, so scrolled content stops short of the header.
        "md:sticky md:top-14 md:z-30 md:bg-background lg:top-12",
        fade && "network-notice-swap",
        spaced && (listPage ? "mb-4 md:mb-6" : "mb-10 md:mb-6"),
        fullScreenFlow && "max-lg:hidden",
        dismissed && "max-md:hidden",
      )}
      data-testid="network-notice-slot"
      data-dismissed={dismissed || undefined}
    >
      <div
        aria-hidden={dismissed || undefined}
        className={cn("transition-[opacity,visibility] duration-300", dismissed && "invisible opacity-0")}
      >
        <NetworkNotice mode={shown} onDismiss={dismissNetworkNotice} onTryTestnet={pending ? null : tryRealTestnet} />
      </div>
      </div>
    </>
  )
}
