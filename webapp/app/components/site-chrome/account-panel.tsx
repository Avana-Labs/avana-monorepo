"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { ArrowRight, Check, Copy, Globe2, Power } from "@/app/components/icons"
import { NetworkBadge } from "@/app/components/network-badge"
import { AccountTrigger } from "@/app/components/wallet-account-trigger"
import { truncateAddress, walletGradient, type WalletControlSize } from "@/app/components/wallet-control-shared"
import { Button } from "@/components/ui/button"
import { chainIds } from "@/app/lib/chains"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useDisplayedNetworkMode } from "@/app/lib/network-mode/client"
import { requestConnectAfterSwitch } from "@/app/lib/network-mode/try-testnet"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { activeChainKey } from "@/app/lib/web3/active-chain"
import { leaveOpenWalletRequest } from "@/app/lib/routers/wallet-steps"
import { cn } from "@/lib/utils"
import { useAccountPanelSlotRef } from "./account-panel-slots"
import { QUICK_ACTIONS } from "./header-actions"
import { HeaderPanel, HeaderPanelClose, type HeaderPanelVariant } from "./header-panel"
import { networkSwitchTabs } from "./network-switch"

/** The panel's short address: its first and last four characters ("0x00…0a11"), a little shorter than the header's. */
export function panelAddress(address: string): string {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address
}

/** Recent activity's full list: Portfolio's Activity rail. */
export const ACCOUNT_ACTIVITY_HREF = "/portfolio#portfolio2-activity-title"
/** View portfolio. */
export const ACCOUNT_PORTFOLIO_HREF = "/portfolio"
/** Ethereum and Base mainnet: every other chain the app is built for is a test network. */
const MAINNET_CHAIN_IDS: ReadonlySet<number> = new Set([1, 8453])

/** A plain icon button of the panel's top row; on a phone every one has a 40px hit area. */
const ICON_BUTTON_CLASS =
  "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"

/**
 * A Quick action (H18), drawn like a system quick-settings tile: a gray tile one clear step off the panel (--tile, in
 * both themes), no border, the 6px control corner, its Avana cyan icon at the top left and its label at the bottom left
 * in the text colour. The first action (Deposit) is the accent tile, solid cyan with white icon and label, as a system
 * panel marks its active tile; every other tile takes that same cyan on hover (UX16). Three fit across the 340px panel and a 390px phone with 4px between them: 12px labels
 * and 8px side padding leave each label about 84px, and the longest English one ("Pledge LP") takes 54px; a longer
 * translation wraps and the tile grows.
 */
export const QUICK_ACTION_TILE_CLASS =
  "flex min-h-[60px] w-full min-w-0 flex-col items-start justify-between gap-2 break-words rounded-radius-control bg-[hsl(var(--tile))] p-2 text-left text-[12px] leading-4 text-foreground outline-none transition-colors hover:bg-brand hover:text-white focus-visible:ring-2 focus-visible:ring-brand/40 [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-brand [&:hover_svg]:text-white"

/** The accent tile (the first action): solid Avana cyan, white icon and label in both themes. */
export const QUICK_ACTION_ACCENT_TILE_CLASS = cn(
  QUICK_ACTION_TILE_CLASS,
  "bg-brand text-white hover:bg-brand/90 [&_svg]:text-white",
)

/**
 * The banner at the panel's top: a test network, or nothing. The Sandbox has none (Josue 7 Dec 2026): the SANDBOX chip
 * beside the address already says it.
 */
function useModeBanner(sandbox: boolean): string | null {
  const { t } = useTranslation()
  const mode = useDisplayedNetworkMode()
  if (sandbox || mode === "sandbox") return null
  // Every chain mode (Anvil, Ethereum Sepolia) is a test network; with modes off the build's chain says so.
  if (mode || !MAINNET_CHAIN_IDS.has(chainIds()[activeChainKey()])) return t("You're on testnet")
  return null
}

/**
 * Leaves the Sandbox the way the header's network switch does (its chain tab), then opens Connect once the switch has
 * landed (`useConnectAfterSwitch` in the site chrome).
 */
function useLeaveSandbox(): () => void {
  const network = useNetworkMenu()
  return () => {
    const chain = networkSwitchTabs(network.current).find((tab) => tab.id !== "sandbox")
    if (!chain || network.switching) return
    requestConnectAfterSwitch(chain.id)
    network.select(chain.id)
  }
}

/**
 * The account panel (H18), opened by the wallet's header control: the mode banner (Sandbox or testnet), the avatar,
 * short address (with copy) and Log out; the portfolio value with its 24h change; the nine Quick actions as soft tiles,
 * three across; View portfolio; then the last eight rows of Activity and View all activity. The value and the rows read
 * the page's providers, so the page tree draws them into the panel's slots (`account-panel-slots.ts`). The header's
 * panel on desktop, scrolling inside its max height; a full-screen sheet on phones; a page change or a pick closes it.
 */
export function AccountPanelMenu({
  size,
  address,
  label,
  title,
  chip = false,
  sandbox = false,
  initialOpen = false,
  onDisconnect,
  testId,
}: {
  size: WalletControlSize
  address: string
  /** The trigger's label in place of the short address ("Sandbox", an ENS name). */
  label?: string
  /** The trigger's tooltip, the full address by default. */
  title?: string
  chip?: boolean
  sandbox?: boolean
  initialOpen?: boolean
  /** A chain wallet's disconnect, behind Log out. The Sandbox's Log out leaves the Sandbox instead; the dev wallet has none. */
  onDisconnect?: () => void
  testId?: string
}) {
  const [open, setOpen] = useState(initialOpen)
  const pathname = usePathname()
  const shownPath = useRef(pathname)
  useEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    setOpen(false)
  }, [pathname])

  const { t } = useTranslation()
  const variant: HeaderPanelVariant = size === "desktop" ? "popover" : "sheet"
  const titleId = useId()
  return (
    <HeaderPanel
      variant={variant}
      open={open}
      onOpenChange={setOpen}
      title={t("Account")}
      labelledBy={titleId}
      testId="account-panel"
      trigger={
        <AccountTrigger size={size} address={address} label={label} chip={chip} title={title} data-testid={testId} />
      }
    >
      <AccountPanelBody
        variant={variant}
        titleId={titleId}
        address={address}
        sandbox={sandbox}
        onClose={() => setOpen(false)}
        onDisconnect={onDisconnect}
      />
    </HeaderPanel>
  )
}

function AccountPanelBody({
  variant,
  titleId,
  address,
  sandbox,
  onClose,
  onDisconnect,
}: {
  variant: HeaderPanelVariant
  titleId: string
  address: string
  sandbox: boolean
  onClose: () => void
  onDisconnect?: () => void
}) {
  const { t } = useTranslation()
  const valueSlot = useAccountPanelSlotRef("value")
  const activitySlot = useAccountPanelSlotRef("activity")
  const activityTitleId = useId()
  const banner = useModeBanner(sandbox)
  const leaveSandbox = useLeaveSandbox()
  const logOut = sandbox ? leaveSandbox : onDisconnect
  const sheet = variant === "sheet"
  const iconButton = cn(ICON_BUTTON_CLASS, sheet ? "size-10" : "size-9")

  return (
    <div className="pb-4">
      {banner ? (
        <div
          className="flex items-center gap-2 bg-brand-soft px-4 py-2.5 text-[13px] leading-[18px] text-foreground"
          data-testid="account-mode-banner"
        >
          <Globe2 aria-hidden className="size-4 shrink-0 text-brand" />
          <span className="font-medium">{banner}</span>
        </div>
      ) : null}

      {/* UX30 (Josue, 5 Dec), wireframe B's top: the wallet's mark and address on one line, the network and Log out at
          its end, then the net value. */}
      <div className={cn("flex items-center justify-between gap-2 pe-2 ps-4", sheet ? "pt-2" : "pt-3")}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className="block size-8 shrink-0 rounded-full ring-1 ring-border"
            style={{ background: walletGradient(address) }}
          />
          <div className="flex min-w-0 items-center gap-0.5">
            {/* The address short and small (Josue, 5 Dec): its first and last four characters at 13px. Hovering shows it
                whole and the copy button copies it whole; its accessible name stays the account's usual short form. */}
            <h2
              id={titleId}
              aria-label={`${t("Account")}: ${truncateAddress(address)}`}
              className="min-w-0 truncate text-[13px] font-medium leading-5 text-foreground"
              title={address}
              data-account-address=""
            >
              {panelAddress(address)}
            </h2>
            <CopyAddressButton address={address} sheet={sheet} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* UX15: the network the panel's account is on (Sandbox, Local, Sepolia), beside Log out. */}
          <span data-testid="account-network-badge" className="inline-flex empty:hidden">
            <NetworkBadge size="compact" />
          </span>
          {logOut ? (
            <button
              type="button"
              aria-label={t("Log out")}
              title={t("Log out")}
              className={iconButton}
              onClick={() => {
                onClose()
                // A request still on the wallet's screen is left there: the network notice says so (check 114).
                if (!sandbox) leaveOpenWalletRequest({ forget: true })
                logOut()
              }}
            >
              <Power aria-hidden className="size-[22px]" />
            </button>
          ) : null}
          {sheet ? <HeaderPanelClose variant="sheet" onClose={onClose} /> : null}
        </div>
      </div>

      {/* The net value sits on the panel itself, in line with the tiles under it: no card behind it (Josue, 5 Dec). */}
      <div ref={valueSlot} className="mx-4 mt-4 empty:hidden" data-account-slot="value" />

      <ul className="grid grid-cols-3 gap-1 px-4 pt-4" aria-label={t("Quick actions")} data-testid="account-quick-actions">
        {QUICK_ACTIONS.map((action, index) => (
          <li key={action.href} className="flex min-w-0">
            <Link
              href={action.href}
              prefetch={false}
              onClick={onClose}
              className={index === 0 ? QUICK_ACTION_ACCENT_TILE_CLASS : QUICK_ACTION_TILE_CLASS}
            >
              <ActionIcon label={action.icon} />
              <span>{t(action.label)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="px-4 pt-2">
        <Button asChild variant="secondary" className="h-8 w-full gap-1.5 text-[13px]">
          <Link href={ACCOUNT_PORTFOLIO_HREF} prefetch={false} onClick={onClose}>
            <span>{t("View portfolio")}</span>
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>

      <section className="pt-5" aria-labelledby={activityTitleId}>
        <h3 id={activityTitleId} className={cn(SECTION_TITLE_CLASS, "px-4 pb-1")}>
          {t("Recent activity")}
        </h3>
        <div ref={activitySlot} data-account-slot="activity" />
        <div className="px-4 pt-2.5">
          <Button asChild variant="secondary" size="sm" className="gap-1.5 px-3">
            <Link href={ACCOUNT_ACTIVITY_HREF} prefetch={false} onClick={onClose}>
              <span>{t("View all activity")}</span>
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
      </section>
    </div>
  )
}

/** Copies the full address; a check and a screen-reader "Copied" confirm it for a moment. */
function CopyAddressButton({ address, sheet }: { address: string; sheet: boolean }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(id)
  }, [copied])
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(address)
          .then(() => setCopied(true))
          .catch(() => {})
      }}
      className={cn(ICON_BUTTON_CLASS, "tap-area relative", sheet ? "size-10" : "size-7")}
      aria-label={`${t("Copy address")} ${address}`}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </button>
  )
}
