"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { ArrowRight, Check, Copy, Droplets, PieChart, Power, Settings } from "@/app/components/icons"
import { AccountTrigger } from "@/app/components/wallet-account-trigger"
import { truncateAddress, walletGradient, type WalletControlSize } from "@/app/components/wallet-control-shared"
import { Button } from "@/components/ui/button"
import { chainIds } from "@/app/lib/chains"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { activeChainKey } from "@/app/lib/web3/active-chain"
import { cn } from "@/lib/utils"
import { useAccountPanelSlotRef } from "./account-panel-slots"
import { HEADER_ACTION_TILES } from "./header-actions"
import { HeaderPanel, HeaderPanelClose, type HeaderPanelVariant } from "./header-panel"
import { HEADER_NAV_LINKS } from "./site-links"

/** The header's Portfolio page; Recent activity's full list is its Activity column. */
const PORTFOLIO_HREF = HEADER_NAV_LINKS.find((link) => link.label === "Portfolio")?.href ?? "/dashboard"
const ACTIVITY_HREF = `${PORTFOLIO_HREF}#dashboard-activity`
/** Quick actions' Deposit. */
const DEPOSIT_HREF = HEADER_ACTION_TILES.find((tile) => tile.label === "Deposit")?.href ?? "/lend"
/** Ethereum and Base mainnet: every other chain the app is built for is a test network. */
const MAINNET_CHAIN_IDS: ReadonlySet<number> = new Set([1, 8453])

/** Whether the first tile is the testnet faucet: on a test network, never in the Sandbox, whose wallet is simulated. */
function offersTestFunds(sandbox: boolean): boolean {
  return !sandbox && !MAINNET_CHAIN_IDS.has(chainIds()[activeChainKey()])
}

/** Opens Settings: the header's panel on desktop; on a phone, the menu that holds it. */
function openSettings() {
  const gear = document.querySelector<HTMLElement>('[data-header-trigger="settings"]')
  if (gear && gear.offsetParent !== null) gear.click()
  else document.querySelector<HTMLElement>('[aria-controls="mobile-site-nav"]')?.click()
}

/** The faucet grant, loaded on the click so its code stays out of the header. Its toast shows the progress. */
function getTestFunds(address: string) {
  void import("@/app/lib/onboarding/testnet-funding")
    .then(({ fundTestnetWallet }) => fundTestnetWallet(address))
    .catch(() => undefined)
}

/**
 * The two tiles: the outlined button, its icon over its label, so a long label wraps instead of being cut (the
 * Russian "Get test funds" is twice the English).
 */
const TILE_CLASS =
  "h-auto w-full flex-col items-start justify-start gap-2 whitespace-normal py-3 text-start leading-4 [&_svg]:size-[18px] [&_svg]:text-brand"

/**
 * The account panel (H15), opened by the connected wallet's header control: the wallet's avatar and address (with
 * copy), Settings and Disconnect at the top right, the portfolio value and its change, Get test funds (Deposit off the
 * testnet and in the Sandbox) and View portfolio, then the last three rows of Activity and View all activity. The
 * value and the rows read the page's providers, so the page tree draws them into the panel's slots
 * (`account-panel-slots.ts`). The header's panel on desktop, a full-screen sheet on phones; a page change closes it.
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
  const activityTitleId = useId()
  const sheet = variant === "sheet"
  // On a phone every icon button has a 40px hit area.
  const iconButton = cn(
    "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40",
    sheet ? "size-10" : "size-8",
  )

  return (
    <div className={cn("pb-4", sheet ? "pt-2" : "pt-4")}>
      <div className={cn("flex items-start justify-between gap-3", sheet ? "pe-2 ps-4" : "px-4")}>
        <span
          aria-hidden
          className={cn("size-10 shrink-0 rounded-full ring-1 ring-border", sheet && "mt-1")}
          style={{ background: walletGradient(address) }}
        />
        <div className="flex items-center gap-0.5">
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

      <div className="flex min-w-0 items-center gap-1 px-4 pt-2">
        <h2
          id={titleId}
          aria-label={`${t("Account")}: ${truncateAddress(address)}`}
          className="min-w-0 truncate font-data text-[16px] font-medium tabular-nums text-foreground"
          title={address}
        >
          {truncateAddress(address)}
        </h2>
        <CopyAddressButton address={address} sheet={sheet} />
        {sandbox ? (
          <span className="ms-1 shrink-0 rounded-full border border-border px-2 py-0.5 text-[12px] leading-4 text-muted-foreground">
            {t("Sandbox")}
          </span>
        ) : null}
      </div>

      <div ref={valueSlot} className="px-4 pt-3 empty:hidden" data-account-slot="value" />

      <div className="grid grid-cols-2 gap-2 px-4 pt-4">
        {offersTestFunds(sandbox) ? (
          <Button
            variant="outline"
            className={TILE_CLASS}
            onClick={() => {
              onClose()
              getTestFunds(address)
            }}
          >
            <Droplets aria-hidden />
            <span>{t("Get test funds")}</span>
          </Button>
        ) : (
          <Button asChild variant="outline" className={TILE_CLASS}>
            <Link href={DEPOSIT_HREF} prefetch={false} onClick={onClose}>
              <ActionIcon label="deposit" />
              <span>{t("Deposit")}</span>
            </Link>
          </Button>
        )}
        <Button asChild variant="outline" className={TILE_CLASS}>
          <Link href={PORTFOLIO_HREF} prefetch={false} onClick={onClose}>
            <PieChart aria-hidden />
            <span>{t("View portfolio")}</span>
          </Link>
        </Button>
      </div>

      <section className="pt-5" aria-labelledby={activityTitleId}>
        <h3 id={activityTitleId} className="px-4 pb-1 text-[13px] font-medium text-foreground">
          {t("Recent activity")}
        </h3>
        <div ref={activitySlot} data-account-slot="activity" />
        <div className="px-4 pt-3">
          <Button asChild variant="outline" className="gap-1.5 !rounded-full [&_svg]:size-4">
            <Link href={ACTIVITY_HREF} prefetch={false} onClick={onClose}>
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
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40",
        sheet ? "size-10" : "size-7",
      )}
      aria-label={`${t("Copy address")} ${address}`}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </button>
  )
}
