"use client"

import { shortAddress } from "@/app/lib/short-address"
import { usePathname } from "next/navigation"
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react"
import { Check, Copy, Globe2, Power } from "@/app/components/icons"
import { PANEL_SEPARATOR_CLASS } from "@/app/components/card-surface-tokens"
import { NetworkBadge } from "@/app/components/network-badge"
import { AccountTrigger } from "@/app/components/wallet-account-trigger"
import { truncateAddress, type WalletControlSize } from "@/app/components/wallet-control-shared"
import { WalletAvatar } from "@/app/components/wallet-avatar"
import { chainIds } from "@/app/lib/chains"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useDisplayedNetworkMode } from "@/app/lib/network-mode/client"
import { activeChainKey } from "@/app/lib/web3/active-chain"
import { leaveOpenWalletRequest } from "@/app/lib/routers/wallet-steps"
import { cn } from "@/lib/utils"
import { useAccountPanelSlotRef } from "./account-panel-slots"
import { accountPanelCarried, useCarriedAccountPanel } from "./account-panel-carry"
import { HeaderPanel, HeaderPanelClose, type HeaderPanelVariant } from "./header-panel"
import type { PanelControl } from "./use-deferred-panel"

/** The address in the app's one short form ("0x0000…0a11"), as every other screen shows it. */
export function panelAddress(address: string): string {
  return shortAddress(address)
}

const MAINNET_CHAIN_IDS: ReadonlySet<number> = new Set([1, 8453])

const loadSettingsSections = () => import("./settings-sections")
const SettingsSections = lazy(() => loadSettingsSections().then((mod) => ({ default: mod.SettingsSections })))

const ICON_BUTTON_CLASS =
  "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"

function useModeBanner(sandbox: boolean): string | null {
  const { t } = useTranslation()
  const mode = useDisplayedNetworkMode()
  if (sandbox || mode === "sandbox") return null
  if (mode || !MAINNET_CHAIN_IDS.has(chainIds()[activeChainKey()])) return t("You're on testnet")
  return null
}

/** The header's panel on desktop, scrolling inside its max height; a full-screen sheet on phones; a page change or a pick closes it. */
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
  control,
}: {
  size: WalletControlSize
  address: string
  label?: string
  title?: string
  chip?: boolean
  sandbox?: boolean
  initialOpen?: boolean
  onDisconnect?: () => void
  testId?: string
  /** Set when the header draws the trigger itself (wallet-control.tsx). */
  control?: PanelControl
}) {
  const [ownOpen, setOwnOpen] = useState(() => initialOpen || (!control && accountPanelCarried(size)))
  const open = control?.open ?? ownOpen
  const setOpen = useCarriedAccountPanel(size, open, control?.onOpenChange ?? setOwnOpen)
  // The Settings under the value load with the trigger, so opening the panel never shows an empty block first.
  useEffect(() => {
    void loadSettingsSections().catch(() => undefined)
  }, [])
  const pathname = usePathname()
  const shownPath = useRef(pathname)
  useEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    setOpen(false)
  }, [pathname, setOpen])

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
      control={control}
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
  const banner = useModeBanner(sandbox)
  const logOut = sandbox ? undefined : onDisconnect
  const sheet = variant === "sheet"
  const iconButton = cn(ICON_BUTTON_CLASS, sheet ? "size-10" : "size-9")

  return (
    <div className="pb-4">
      {banner ? (
        <div
          className="flex items-center gap-2 bg-brand-soft px-4 py-2.5 text-[13px] leading-[18px] text-foreground"
          data-testid="account-mode-banner"
        >
          <Globe2 aria-hidden className="size-4 shrink-0 text-[hsl(var(--brand))]" />
          <span className="font-medium">{banner}</span>
        </div>
      ) : null}

      {/* The top: the wallet's mark and address on one line, the network and Log out at
          its end, then the net value. */}
      <div className={cn("flex items-center justify-between gap-2 pe-2 ps-4", sheet ? "pt-2" : "pt-3")}>
        <div className="flex min-w-0 items-center gap-2.5">
          <WalletAvatar address={address} className="size-9" />
          <div className="flex min-w-0 items-center gap-0.5">
            {/* The address short and small, in the app's one short form at 13px. Hovering shows it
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
          {/* The network the panel's account is on (Sandbox, Local, Sepolia), beside Log out. */}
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

      {/* The net value and its day's chart sit on the panel itself: no card behind them. */}
      <div ref={valueSlot} className="mx-4 mt-4 empty:hidden" data-account-slot="value" />

      {/* Under the value, the app's Settings. The phone's sheet leaves out Resources, which its menu carries. */}
      <div aria-hidden className={cn(PANEL_SEPARATOR_CLASS, "mx-4 mt-4")} />
      <div data-testid="account-settings">
        <Suspense fallback={<div className="h-40" />}>
          <SettingsSections slim={sheet} />
        </Suspense>
      </div>
    </div>
  )
}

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
