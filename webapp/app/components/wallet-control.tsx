"use client"

import { useEffect, useState } from "react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { IS_DEV_SHORTCUT_MODE, TEST_MODE_WALLET_ADDRESS } from "@/app/lib/test-mode"
import { loadWeb3Module, useWalletGate } from "@/app/lib/web3/wallet-gate"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { requestWalletDisconnect } from "@/app/lib/web3/wallet-disconnect-request"
import { useWalletSlotRef } from "@/app/lib/web3/wallet-slots"
import { parkSiweSession } from "@/app/lib/siwe/auth-store"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { useDisplayedNetworkMode } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { AccountTrigger } from "@/app/components/wallet-account-trigger"
import { WalletCtaText } from "@/app/components/wallet-cta-text"
import { warmAccountPanel } from "@/app/components/site-chrome/account-panel-slots"
import { carryAccountPanel, useCarriedAccountPanel } from "@/app/components/site-chrome/account-panel-carry"
import { useDeferredPanel } from "@/app/components/site-chrome/use-deferred-panel"
import { scheduleIdle } from "@/app/lib/web3/schedule-idle"
import {
  WALLET_CTA_BUTTON,
  WALLET_CTA_LABEL,
  WALLET_SLOT_MIN,
  WALLET_TRIGGER_WIDTH,
  walletButtonClasses,
  type WalletControlSize,
} from "@/app/components/wallet-control-shared"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

function ConnectedWalletSlot({ size }: { size: WalletControlSize }) {
  const ref = useWalletSlotRef(size === "mobile" ? "wallet-control-mobile" : "wallet-control-desktop")
  const token = useSiweToken()
  const { cta } = walletButtonClasses(size)
  // Until the SDK's control lands in the slot (the first click of a visit downloads it), the header keeps a control in its place: the Connect button's own words (no wallet is picked yet), or the signed-in wallet's pill.
  const [asked, setAsked] = useState(false)
  const fallback = token?.wallet ? (
    <AccountTrigger
      size={size}
      address={token.wallet}
      aria-haspopup="dialog"
      data-panel-loading={asked ? "" : undefined}
      onClick={() => {
        setAsked(true)
        carryAccountPanel(size)
      }}
    />
  ) : (
    <span className={buttonVariants({ ...WALLET_CTA_BUTTON, className: cta })} aria-hidden>
      <WalletCtaText size={size} />
    </span>
  )
  return (
    <>
      <span ref={ref} className="peer contents" />
      <span className="contents peer-[:not(:empty)]:hidden" data-wallet-slot-fallback="">
        {fallback}
      </span>
    </>
  )
}

/** It picks one of three implementations: - dev open-gate/test mode  → the shared dev wallet rendered as a real address pill - wallet SDK not mounted   → the lightweight idle control (Connect / token account pill) - wallet SDK mounted       → the full ConnectKit + SIWE flow (dynamically loaded) This module has NO static wagmi/connectkit imports, so a guest never downloads the wallet SDK just to render the header's Connect button. */
export function WalletControl({ size = "desktop" }: { size?: WalletControlSize }) {
  const { active } = useWalletGate()
  const sandbox = useDisplayedNetworkMode() === "sandbox"
  return (
    <span
      data-wallet-control={size}
      className={
        // The Sandbox's chip carries words, not an address: no cap, and it may give way (two lines) when the row is short.
        size === "desktop"
          ? cn("inline-flex h-9 items-center justify-end", WALLET_SLOT_MIN, !sandbox && cn("shrink-0", WALLET_TRIGGER_WIDTH.desktop))
          : "contents"
      }
    >
      {sandbox ? (
        <SandboxWalletControl size={size} />
      ) : IS_DEV_SHORTCUT_MODE ? (
        <DevWalletControl size={size} />
      ) : active ? (
        <ConnectedWalletSlot size={size} />
      ) : (
        <IdleWalletControl size={size} />
      )}
    </span>
  )
}

/** The longest a page with a wallet pill waits for an idle moment before it fetches the account panel's code. */
const PANEL_IDLE_MS = 5_000

const AccountPanel = preloadedComponent(
  () => import("@/app/components/site-chrome/account-panel").then((mod) => mod.AccountPanelMenu),
  () => null,
)

function DeferredAccountMenu({
  testId,
  ...props
}: {
  size: WalletControlSize
  address: string
  label?: string
  title?: string
  chip?: boolean
  sandbox?: boolean
  onDisconnect?: () => void
  testId?: string
}) {
  const panel = useDeferredPanel(AccountPanel)
  const onOpenChange = useCarriedAccountPanel(props.size, panel.control.open, panel.control.onOpenChange)
  // The panel's code comes down once the page is idle, so the first click opens it at once, never after a download.
  useEffect(() => scheduleIdle(() => void AccountPanel.preload().catch(() => undefined), PANEL_IDLE_MS), [])
  const warm = () => {
    panel.onIntent()
    warmAccountPanel()
  }
  return (
    <>
      <AccountTrigger
        size={props.size}
        address={props.address}
        label={props.label}
        chip={props.chip}
        title={props.title}
        data-testid={testId}
        {...panel.triggerProps}
        onPointerEnter={warm}
        onFocus={warm}
      />
      {panel.used ? <AccountPanel {...props} control={{ ...panel.control, onOpenChange }} /> : null}
    </>
  )
}

/** Dev open-gate: the shared dev wallet reads+writes real Convex just like any user. Render it as a normal connected wallet — truncated address + gradient icon — so the dev environment matches production. */
function DevWalletControl({ size }: { size: WalletControlSize }) {
  return <DeferredAccountMenu size={size} address={TEST_MODE_WALLET_ADDRESS} testId="test-mode-wallet" />
}

/** Sandbox: the tab's simulated wallet, labelled so the active mode stays visible, opening the same account panel with the Sandbox's figures. No wallet SDK, connection or signature, so nothing to disconnect. */
function SandboxWalletControl({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  return (
    <DeferredAccountMenu
      size={size}
      address={SANDBOX_WALLET_ADDRESS}
      // "Sandbox", as the header's network switch: short, so the header barely moves when it turns into Get Started.
      label={t("Sandbox")}
      title={t("Simulated wallet. All activity is simulated.")}
      chip
      sandbox
      testId="sandbox-wallet"
    />
  )
}

/** Connect calls `connect()`, which loads the SDK and opens the Connect a wallet panel; a signed-in wallet's control opens its account panel without the SDK (whose restore is already under way via the gate). */
function IdleWalletControl({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  const { activate } = useWalletGate()
  const getStarted = useGetStarted()
  const token = useSiweToken()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const { cta } = walletButtonClasses(size)

  if (!mounted) {
    // The server already knows the signed-in wallet: its pill paints from the first frame, never "Get Started" first.
    if (token?.wallet) return <AccountTrigger size={size} address={token.wallet} aria-haspopup="dialog" />
    return (
      <span className={buttonVariants({ ...WALLET_CTA_BUTTON, className: cta })} aria-hidden>
        <WalletCtaText size={size} />
      </span>
    )
  }

  if (token?.wallet) {
    return (
      <DeferredAccountMenu
        size={size}
        address={token.wallet}
        onDisconnect={() => {
          // The page forgets the wallet at once; the SDK, mounted for it, then disconnects it.
          requestWalletDisconnect()
          activate()
          parkSiweSession()
        }}
      />
    )
  }

  return (
    <Button
      type="button"
      {...WALLET_CTA_BUTTON}
      onClick={getStarted}
      onPointerEnter={preloadWalletSdk}
      onFocus={preloadWalletSdk}
      className={cta}
      aria-label={t(WALLET_CTA_LABEL[size])}
    >
      <WalletCtaText size={size} />
    </Button>
  )
}

function preloadWalletSdk() {
  void loadWeb3Module().catch(() => undefined)
}
