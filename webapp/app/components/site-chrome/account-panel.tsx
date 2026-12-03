"use client"

/* eslint-disable @next/next/no-img-element */
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { ArrowRight, Check, Copy, Power, Settings } from "@/app/components/icons"
import { AccountTrigger } from "@/app/components/wallet-account-trigger"
import { truncateAddress, type WalletControlSize } from "@/app/components/wallet-control-shared"
import { Button } from "@/components/ui/button"
import { walletChainName } from "@/app/lib/chains"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useDisplayedNetworkMode } from "@/app/lib/network-mode/client"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { activeChainKey } from "@/app/lib/web3/active-chain"
import { cn } from "@/lib/utils"
import { useAccountPanelSlotRef } from "./account-panel-slots"
import { networkIconSrc } from "./chrome-triggers"
import { QUICK_ACTIONS } from "./header-actions"
import { HeaderPanel, HeaderPanelClose, type HeaderPanelVariant } from "./header-panel"
import { networkSwitchTabs } from "./network-switch"

/** Recent activity's full list: Portfolio's Activity rail. */
export const ACCOUNT_ACTIVITY_HREF = "/portfolio#portfolio2-activity-title"

/** Opens Settings: the header's panel on desktop; on a phone, the menu that holds it. */
function openSettings() {
  const gear = document.querySelector<HTMLElement>('[data-header-trigger="settings"]')
  if (gear && gear.offsetParent !== null) gear.click()
  else document.querySelector<HTMLElement>('[aria-controls="mobile-site-nav"]')?.click()
}

/** A plain icon button of the panel's top row; on a phone every one has a 40px hit area. */
const ICON_BUTTON_CLASS =
  "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"

/**
 * A Quick action: the outlined button's bordered surface, its brand icon over a short label. Three fit across the 340px
 * panel and a 390px phone: 12px labels and 2px side padding leave each label about 90px, and the longest English one
 * ("Pledge LP") takes 54px.
 */
export const QUICK_ACTION_CARD_CLASS =
  "h-auto w-full min-w-0 flex-col gap-1.5 whitespace-normal break-words px-0.5 py-2.5 text-center text-[12px] leading-4 text-foreground [&_svg]:size-[18px] [&_svg]:text-brand"

/** The network chip's name and icon: the network the header shows (Sandbox, Sepolia), else the wallet's chain. */
function useNetworkChip(sandbox: boolean): { label: string; icon: string } {
  const { t } = useTranslation()
  const mode = useDisplayedNetworkMode()
  if (sandbox || mode === "sandbox") return { label: t("Sandbox"), icon: networkIconSrc("sandbox") }
  const tab = mode ? networkSwitchTabs(mode).find((entry) => entry.id === mode) : undefined
  if (tab) return { label: tab.label, icon: tab.icon }
  const chain = activeChainKey()
  return { label: walletChainName(chain), icon: networkIconSrc(chain) }
}

/**
 * The account panel (H16), opened by the connected wallet's header control: the short address (with copy) and its
 * network, Settings and Disconnect at the top right; the portfolio value as the panel's one large figure with its 24h
 * change; Quick actions, nine cards three across; then the last three rows of Activity and View all. The value and the
 * rows read the page's providers, so the page tree draws them into the panel's slots (`account-panel-slots.ts`). The
 * header's panel on desktop, a full-screen sheet on phones; a page change or a pick closes it.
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
  /** Without it (the Sandbox, the dev wallet) there is nothing to disconnect, and no button. */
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
        onDisconnect={
          onDisconnect
            ? () => {
                setOpen(false)
                onDisconnect()
              }
            : undefined
        }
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
  const actionsTitleId = useId()
  const activityTitleId = useId()
  const network = useNetworkChip(sandbox)
  const sheet = variant === "sheet"
  const iconButton = cn(ICON_BUTTON_CLASS, sheet ? "size-10" : "size-8")

  return (
    <div className={cn("pb-4", sheet ? "pt-2" : "pt-3")}>
      <div className="flex items-center justify-between gap-2 pe-2 ps-4">
        <div className="flex min-w-0 items-center gap-1">
          <h2
            id={titleId}
            aria-label={`${t("Account")}: ${truncateAddress(address)}`}
            className="min-w-0 truncate font-data text-[14px] font-medium tabular-nums text-foreground"
            title={address}
          >
            {truncateAddress(address)}
          </h2>
          <CopyAddressButton address={address} sheet={sheet} />
          <span
            className="inline-flex min-w-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[12px] leading-4 text-muted-foreground"
            data-testid="account-network"
          >
            <img src={network.icon} alt="" width={12} height={12} className="size-3 shrink-0 rounded-full" />
            <span className="truncate">{network.label}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={t("Settings")}
            title={t("Settings")}
            className={iconButton}
            onClick={() => {
              onClose()
              window.setTimeout(openSettings, 0)
            }}
          >
            <Settings aria-hidden className="size-[18px]" />
          </button>
          {onDisconnect ? (
            <button
              type="button"
              aria-label={t("Disconnect")}
              title={t("Disconnect")}
              className={iconButton}
              onClick={onDisconnect}
            >
              <Power aria-hidden className="size-[18px]" />
            </button>
          ) : null}
          {sheet ? <HeaderPanelClose variant="sheet" onClose={onClose} /> : null}
        </div>
      </div>

      <div ref={valueSlot} className="px-4 pt-3 empty:hidden" data-account-slot="value" />

      <section className="px-4 pt-5" aria-labelledby={actionsTitleId}>
        <h3 id={actionsTitleId} className={cn(SECTION_TITLE_CLASS, "pb-2")}>
          {t("Quick actions")}
        </h3>
        <ul className="grid grid-cols-3 gap-2" data-testid="account-quick-actions">
          {QUICK_ACTIONS.map((action) => (
            <li key={action.href} className="flex min-w-0">
              <Button asChild variant="outline" className={QUICK_ACTION_CARD_CLASS}>
                <Link href={action.href} prefetch={false} onClick={onClose}>
                  <ActionIcon label={action.icon} />
                  <span>{t(action.label)}</span>
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="pt-5" aria-labelledby={activityTitleId}>
        <h3 id={activityTitleId} className={cn(SECTION_TITLE_CLASS, "px-4 pb-1")}>
          {t("Recent activity")}
        </h3>
        <div ref={activitySlot} data-account-slot="activity" />
        <div className="px-4 pt-3">
          <Button asChild variant="outline" className="h-8 w-full gap-1.5 text-[13px]">
            <Link href={ACCOUNT_ACTIVITY_HREF} prefetch={false} onClick={onClose}>
              <span>{t("View all")}</span>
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
      className={cn(ICON_BUTTON_CLASS, sheet ? "size-10" : "size-7")}
      aria-label={`${t("Copy address")} ${address}`}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </button>
  )
}
