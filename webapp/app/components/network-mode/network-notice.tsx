"use client"

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ArrowRight, X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode, useNetworkSwitch } from "@/app/lib/network-mode/client"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { tryTestnetName, useConnectAfterSwitch, useTryRealTestnet } from "@/app/lib/network-mode/try-testnet"
import { dismissLeftOpenWalletRequest, subscribeWalletRequestLeftOpen, walletRequestLeftOpen } from "@/app/lib/routers/wallet-steps"
import { readClosedNetworkNotices, writeClosedNetworkNotice } from "@/app/lib/network-mode/notice-closed"
import { cn } from "@/lib/utils"

/**
 * Publishes the pinned strip's height as --notice-band, so the list pages' sticky section bars stop under it instead
 * of behind it (a tablet showed the strip over the top 41px of Earn's and Borrow's section titles). 0 where the strip
 * is not pinned (phones) or takes no room (closed, or stepped aside on a full-screen flow).
 */
function trackNoticeBand(slot: HTMLDivElement | null) {
  if (!slot) return
  const root = document.documentElement
  const publish = () => {
    const pinned = getComputedStyle(slot).position === "sticky"
    root.style.setProperty("--notice-band", `${pinned ? slot.offsetHeight : 0}px`)
  }
  publish()
  const observer = new ResizeObserver(publish)
  observer.observe(slot)
  window.addEventListener("resize", publish)
  return () => {
    observer.disconnect()
    window.removeEventListener("resize", publish)
    root.style.removeProperty("--notice-band")
  }
}

/** The notice's text for a mode, or null for a mode that needs none (the local Anvil chain). */
export function networkNoticeText(mode: NetworkModeId, t: (key: string) => string): string | null {
  if (mode === "sandbox") return t("You're in Practice Mode on the Sandbox.")
  if (mode === "ethereum-sepolia" || mode === "base-sepolia") {
    return t("You're on {network}. Testnet tokens have no real value.").replace("{network}", networkModeFor(mode).label)
  }
  return null
}

// The networks whose notice this browser closed (lib/network-mode/notice-closed.ts). The server and the first client
// render draw every notice; the inline script in the root layout has already marked <html>, so globals.css keeps a
// closed one from painting until this store takes over after hydration.
const NO_CLOSED_NOTICES: readonly string[] = []
let closedNotices: readonly string[] = NO_CLOSED_NOTICES
const noticeListeners = new Set<() => void>()

/** The stored list, the same array while it has not changed (useSyncExternalStore compares by identity). */
function closedNoticesSnapshot(): readonly string[] {
  const read = readClosedNetworkNotices()
  if (read.length !== closedNotices.length || read.some((mode, index) => mode !== closedNotices[index])) closedNotices = read
  return closedNotices
}

function subscribeNotice(listener: () => void) {
  noticeListeners.add(listener)
  return () => {
    noticeListeners.delete(listener)
  }
}

/** Closes `mode`'s notice in this browser for good; the other network's notice keeps its own choice. */
export function dismissNetworkNotice(mode: NetworkModeId) {
  writeClosedNetworkNotice(mode)
  for (const listener of [...noticeListeners]) listener()
}

function useNetworkNoticeClosed(mode: NetworkModeId | null): boolean {
  const closed = useSyncExternalStore(subscribeNotice, closedNoticesSnapshot, () => NO_CLOSED_NOTICES)
  return mode !== null && closed.includes(mode)
}

// The strip's place holds one notice at a time. A notice more urgent than the network's takes the place while it
// shows, the most urgent first, and the network notice comes back when they all leave.
/** The notices that take the place, most urgent first. */
export const NOTICE_RANK = { networkSwitch: 0, liquidation: 1, testFunds: 2, walletSetup: 3, goodNews: 4 } as const
const placeTakers = new Map<number, number>()
const placeListeners = new Set<() => void>()

function subscribePlace(listener: () => void) {
  placeListeners.add(listener)
  return () => {
    placeListeners.delete(listener)
  }
}

/** The most urgent rank holding the place, or Infinity when none does. */
function mostUrgentTaker(): number {
  return placeTakers.size === 0 ? Infinity : Math.min(...placeTakers.keys())
}

function useMostUrgentTaker(): number {
  return useSyncExternalStore(subscribePlace, mostUrgentTaker, () => Infinity)
}

function useNoticePlaceTaken(): boolean {
  return useMostUrgentTaker() !== Infinity
}

/**
 * While `active`, this notice holds the strip's place and the network notice steps aside. True while it is the most
 * urgent one that does, so only that one draws its strip.
 */
export function useTakeNoticePlace(active: boolean, rank: number): boolean {
  useEffect(() => {
    if (!active) return
    placeTakers.set(rank, (placeTakers.get(rank) ?? 0) + 1)
    for (const listener of [...placeListeners]) listener()
    return () => {
      const left = (placeTakers.get(rank) ?? 1) - 1
      if (left > 0) placeTakers.set(rank, left)
      else placeTakers.delete(rank)
      for (const listener of [...placeListeners]) listener()
    }
  }, [active, rank])
  const urgent = useMostUrgentTaker()
  return active && rank <= urgent
}

/** A link or button inside the strip, after its text: the look of "Try the real testnet". */
export const NOTICE_LINK_CLASS =
  "tap-area-y relative inline-flex min-h-7 items-center gap-1 rounded-full px-1.5 text-[13px] font-semibold leading-5 text-brand underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * Every notice under the header, in one look: a slim muted strip, its sentence and links centred, a close button at
 * the end. The Sandbox / Sepolia notice, a wallet request left open, a slow network switch, a position close to
 * liquidation, test funds on their way and a wallet still to set up all use it, in the same place.
 */
export function NoticeStrip({
  children,
  onDismiss,
  testId,
  tone = "neutral",
}: {
  /** The sentence (role="status" or "alert") and its links. */
  children: ReactNode
  /** "brand": the light purple strip, for the Sandbox notice only; every other notice stays neutral. */
  tone?: "neutral" | "brand"
  /** The close button; none while the notice cannot be closed yet (test funds still on their way). */
  onDismiss?: () => void
  testId: string
}) {
  const { t } = useTranslation()
  return (
    <div
      data-testid={testId}
      className={cn(
        "border-b px-4 py-1.5 sm:px-6",
        tone === "brand"
          ? "border-brand-light/70 bg-brand-light/40 dark:border-brand-light/25 dark:bg-brand-light/15"
          : "border-border bg-muted/50 dark:border-white/12",
      )}
    >
      {/* The text and its links wrap together; the close button keeps its own place beside them, never a line of its
          own (S7-126). */}
      <div className="mx-auto flex max-w-[1152px] items-center justify-center gap-x-3">
        <div className={cn("flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 max-sm:flex-1", onDismiss && "max-sm:pl-7")}>
          {children}
        </div>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t("Dismiss")}
            className="tap-area relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-[18px]" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  )
}

/**
 * "You're in Practice Mode on the Sandbox." / "You're on Ethereum Sepolia. Testnet tokens have
 * no real value." A slim strip in the page flow under the header, so it takes its own space and never
 * covers a heading, breadcrumb or button. Only its close button dismisses it; Escape and a tap elsewhere
 * does not, since the strip leaving would move the page under that tap. Closed, it stays away in this browser for
 * that network.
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

  if (!text) return null
  return (
    <NoticeStrip onDismiss={onDismiss} testId="network-notice" tone={mode === "sandbox" ? "brand" : "neutral"}>
      <span role="status" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
        {text}
      </span>
      {mode === "sandbox" && onTryTestnet ? (
        <button type="button" onClick={onTryTestnet} data-testid="network-notice-try-testnet" className={NOTICE_LINK_CLASS}>
          {/* Names the network the button opens, Ethereum Sepolia, by its short name. */}
          {t("Try the real testnet on {network}").replace("{network}", tryTestnetName() ?? "")}
          <ArrowRight className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </NoticeStrip>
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
    <NoticeStrip onDismiss={dismissLeftOpenWalletRequest} testId="open-wallet-request-notice">
      <span role="alert" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
        {t("A transaction is still waiting in your wallet. Confirm or reject it there.")}
      </span>
    </NoticeStrip>
  )
}

/** A page's own notice (Portfolio's "Finish setting up your wallet"), drawn in the notice place while that page shows. */
export type PageNotice = { readonly text: string; readonly link?: { readonly href: string; readonly label: string; readonly onClick?: () => void } }
let pageNotice: PageNotice | null = null
const pageNoticeListeners = new Set<() => void>()

function setPageNotice(next: PageNotice | null) {
  pageNotice = next
  for (const listener of [...pageNoticeListeners]) listener()
}

/**
 * Puts a page's notice in the notice place while the page shows. A layout effect, so it leaves in the same commit as
 * the page: a page kept alive while hidden takes it away as it hides.
 */
export function usePageNotice(notice: PageNotice | null) {
  const text = notice?.text
  const href = notice?.link?.href
  const label = notice?.link?.label
  const onClick = notice?.link?.onClick
  useLayoutEffect(() => {
    if (!text) return
    setPageNotice({ text, ...(href && label ? { link: { href, label, onClick } } : {}) })
    return () => setPageNotice(null)
  }, [text, href, label, onClick])
}

/** The page's notice in the strip's look; closed, it stays away until its text changes. */
export function PageNoticeStrip() {
  const notice = useSyncExternalStore(
    (listener) => {
      pageNoticeListeners.add(listener)
      return () => {
        pageNoticeListeners.delete(listener)
      }
    },
    () => pageNotice,
    () => null,
  )
  const [closed, setClosed] = useState<string | null>(null)
  const shows = useTakeNoticePlace(notice !== null && closed !== notice.text, NOTICE_RANK.walletSetup)
  if (!shows || !notice) return null
  return (
    <NoticeStrip testId="page-notice" onDismiss={() => setClosed(notice.text)}>
      <span role="status" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
        {notice.text}
      </span>
      {notice.link ? (
        <Link href={notice.link.href} onClick={notice.link.onClick} className={NOTICE_LINK_CLASS}>
          {notice.link.label}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </NoticeStrip>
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
  urgent = null,
}: {
  fullScreenFlow?: boolean
  /** False for a second slot on the page (Ask AI's phone one), so one switch opens one wallet connect. */
  connectAfterSwitch?: boolean
  /**
   * Notices more urgent than the network's (a slow network switch, a position close to liquidation). Each draws its
   * own strip only while it has something to say, and takes the place while it does (useTakeNoticePlace).
   */
  urgent?: ReactNode
} = {}) {
  const { t } = useTranslation()
  const pathname = usePathname() ?? ""
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const tryRealTestnet = useTryRealTestnet()
  useConnectAfterSwitch(connectAfterSwitch)
  const shown = pending?.target ?? mode
  const closed = useNetworkNoticeClosed(shown)
  // Closing keeps the strip's room until the next page, so nothing under it moves.
  const stripRef = useRef<HTMLDivElement>(null)
  const [heldBand, setHeldBand] = useState<{ path: string; height: number } | null>(null)
  const heldHeight = closed && heldBand?.path === pathname ? heldBand.height : 0
  // Only a switch fades the text in. The page-load notice paints with the page: fading it in from opacity 0 kept it
  // out of the Largest Contentful Paint until after hydration, and it is the largest text on a phone (mobile LCP 4.2–7.4 s).
  const [pageLoadMode] = useState(shown)
  const fade = pending !== null || shown !== pageLoadMode
  // One slot per page carries the wallet warning (the one that also opens the connect).
  const leftOpen = useSyncExternalStore(subscribeWalletRequestLeftOpen, walletRequestLeftOpen, () => false)
  // One notice at a time: an urgent one first, then a wallet request left open, then the network's.
  const placeTaken = useNoticePlaceTaken()
  const walletNotice = leftOpen && connectAfterSwitch && !placeTaken ? <OpenWalletRequestNotice /> : null
  if (!shown) {
    return (
      <>
        {urgent}
        {walletNotice}
      </>
    )
  }
  const stepsAside = placeTaken || walletNotice !== null
  // Ask AI keeps its own full-height layout: the right panel's Environment section already names the network.
  if (isAskAIPath(pathname)) {
    return (
      <>
        {urgent}
        {walletNotice}
      </>
    )
  }
  // Under the notice every page starts its first line at the same distance, Umbrella's (64px with the page's own top
  // padding). Ask's chat fills the screen.
  const spaced = networkNoticeText(shown, t) !== null && !pathname.startsWith("/ask")
  // Below md every page but Home opens 16px under the strip, which with the page's own 24px top padding puts each
  // first line at one height as a phone moves between pages, detail pages too (they sat 24px lower,
  // "everything's down"). Home keeps its 40px. From md every page keeps 64px.
  const listPage = pathname !== "/"
  return (
    <div
      key={shown}
      ref={trackNoticeBand}
      // An action flow is full screen below lg with its own "Step 2 of 4" header, which the strip sat above:
      // there the strip steps aside, and comes back from lg where the flow sits under the site header.
      className={cn(
        // From md the strip's place stays pinned under the header while the page scrolls. A closed strip takes no room
        // there; the page keeps its spacing under the header.
        "md:sticky md:top-14 md:z-30 md:bg-background lg:top-12",
        fade && "network-notice-swap",
        spaced && (listPage ? "mb-4 md:mb-6" : "mb-10 md:mb-6"),
        fullScreenFlow && "max-lg:hidden",
        // Phones give a closed strip's room back, its spacing too.
        closed && !stepsAside && "max-md:hidden",
      )}
      data-testid="network-notice-slot"
      data-network-notice-slot={shown}
      data-dismissed={closed || undefined}
    >
      {urgent}
      {walletNotice}
      {closed ? (
        heldHeight > 0 && !stepsAside ? <div aria-hidden style={{ height: heldHeight }} /> : null
      ) : (
        // data-network-notice-mode: globals.css hides a strip this browser closed before hydration reads the choice.
        <div ref={stripRef} data-network-notice-mode={shown} className={cn(stepsAside && "hidden")}>
          <NetworkNotice
            mode={shown}
            onDismiss={() => {
              setHeldBand({ path: pathname, height: stripRef.current?.offsetHeight ?? 0 })
              dismissNetworkNotice(shown)
            }}
            onTryTestnet={pending ? null : tryRealTestnet}
          />
        </div>
      )}
    </div>
  )
}
