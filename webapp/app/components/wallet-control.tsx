"use client"

import { useEffect, useState, type ComponentProps } from "react"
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
import {
  WALLET_CTA_BUTTON,
  WALLET_CTA_LABEL,
  WALLET_TRIGGER_WIDTH,
  walletButtonClasses,
  type WalletControlSize,
} from "@/app/components/wallet-control-shared"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * Once the wallet SDK is active, the real ConnectKit control is rendered by the SDK runtime
 * (a sibling of the app tree) into this slot via a portal — see `wallet-slots.ts`. Keeping
 * wagmi out of the app tree is what stops SDK mount from remounting the whole page.
 */
function ConnectedWalletSlot({ size }: { size: WalletControlSize }) {
  const ref = useWalletSlotRef(size === "mobile" ? "wallet-control-mobile" : "wallet-control-desktop")
  const token = useSiweToken()
  const { cta } = walletButtonClasses(size)
  // Until the SDK's control lands in the slot (the first click of a visit downloads it), the header keeps a control in
  // its place: "Connecting…" in the Connect button's box, or the signed-in wallet's pill. It hides itself the moment the
  // slot has content, so the header never loses the button and nothing shifts (Josue, 23 Dec 2026).
  const fallback = token?.wallet ? (
    <AccountTrigger size={size} address={token.wallet} aria-hidden tabIndex={-1} />
  ) : (
    <span className={buttonVariants({ ...WALLET_CTA_BUTTON, className: cta })} aria-hidden>
      <WalletCtaText size={size} connecting />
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

/**
 * Single wallet control for the whole app. It picks one of three implementations:
 *   - dev open-gate/test mode  → the shared dev wallet rendered as a real address pill
 *   - wallet SDK not mounted   → the lightweight idle control (Connect / token account pill)
 *   - wallet SDK mounted       → the full ConnectKit + SIWE flow (dynamically loaded)
 *
 * This module has NO static wagmi/connectkit imports, so a guest never downloads the wallet
 * SDK just to render the header's Connect button.
 */
export function WalletControl({ size = "desktop" }: { size?: WalletControlSize }) {
  const { active } = useWalletGate()
  // A switch shows its destination's control as soon as it is picked.
  const sandbox = useDisplayedNetworkMode() === "sandbox"
  // The desktop control is as wide as the state it shows, up to the shared cap (WALLET_TRIGGER_WIDTH).
  return (
    <span
      data-wallet-control={size}
      className={
        size === "desktop" ? cn("inline-flex h-9 shrink-0 items-center justify-end", WALLET_TRIGGER_WIDTH.desktop) : "contents"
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

type AccountPanelMenu = typeof import("@/app/components/site-chrome/account-panel").AccountPanelMenu

const loadAccountPanel = () => import("@/app/components/site-chrome/account-panel").then((mod) => mod.AccountPanelMenu)

/**
 * The account panel (H15) before its code loads: the account trigger alone. Hover or focus downloads the panel and
 * settles its total, a click mounts it already open; the trigger is the same either way, so nothing moves.
 */
function DeferredAccountMenu(props: Omit<ComponentProps<AccountPanelMenu>, "initialOpen">) {
  const [Menu, setMenu] = useState<AccountPanelMenu | null>(null)
  const [requested, setRequested] = useState(false)
  if (Menu && requested) return <Menu {...props} initialOpen />
  return (
    <AccountTrigger
      size={props.size}
      address={props.address}
      label={props.label}
      chip={props.chip}
      title={props.title}
      data-testid={props.testId}
      aria-haspopup="dialog"
      aria-expanded={false}
      onClick={() => {
        setRequested(true)
        loadAccountPanel()
          .then((component) => setMenu(() => component))
          .catch(() => undefined)
      }}
      onPointerEnter={preloadAccountPanel}
      onFocus={preloadAccountPanel}
    />
  )
}

/** Hover or focus on the trigger: the panel's code downloads and its total settles, so a click opens on it (UX8). */
function preloadAccountPanel() {
  void loadAccountPanel().catch(() => undefined)
  warmAccountPanel()
}

/**
 * Dev open-gate: the shared dev wallet reads+writes real Convex just like any user.
 * Render it as a normal connected wallet — truncated address + gradient icon — so the
 * dev environment matches production. No amber "Test wallet" label, and no wallet to disconnect.
 */
function DevWalletControl({ size }: { size: WalletControlSize }) {
  return <DeferredAccountMenu size={size} address={TEST_MODE_WALLET_ADDRESS} testId="test-mode-wallet" />
}

/**
 * Sandbox: the tab's simulated wallet, labelled so the active mode stays visible, opening the same account panel
 * with the Sandbox's figures. No wallet SDK, connection or signature, so nothing to disconnect.
 */
function SandboxWalletControl({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  return (
    <DeferredAccountMenu
      size={size}
      address={SANDBOX_WALLET_ADDRESS}
      label={t("Sandbox")}
      title={t("Simulated wallet. All activity is simulated.")}
      chip
      sandbox
      testId="sandbox-wallet"
    />
  )
}

/**
 * Wagmi-free control shown before the wallet SDK mounts. Reads only the persisted SIWE
 * token. Connect calls `connect()`, which loads the SDK and opens the Connect a wallet panel;
 * a signed-in wallet's control opens its account panel without the SDK (whose restore is
 * already under way via the gate).
 *
 * Anti-flicker: wallet/token state is client-only, so SSR + the first client render show a
 * "Get Started" placeholder with the same classes as the real button.
 */
function IdleWalletControl({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  const { activate } = useWalletGate()
  const getStarted = useGetStarted()
  const token = useSiweToken()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const { cta } = walletButtonClasses(size)

  if (!mounted) {
    // The shared Button's own classes, on a span: the same box as the button that replaces it.
    return (
      <span className={buttonVariants({ ...WALLET_CTA_BUTTON, className: cta })} aria-hidden>
        <WalletCtaText size={size} connecting={false} />
      </span>
    )
  }

  if (token?.wallet) {
    return (
      <DeferredAccountMenu
        size={size}
        address={token.wallet}
        onDisconnect={() => {
          // The page forgets the wallet at once; the SDK, mounted for it, then disconnects it. The sign-in itself stays
          // until it expires, so reconnecting the same address does not ask for a signature again (#40).
          requestWalletDisconnect()
          activate()
          parkSiweSession()
        }}
      />
    )
  }

  // Hover or focus downloads the wallet SDK, so the Connect a wallet panel opens soon after the click.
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
      <WalletCtaText size={size} connecting={false} />
    </Button>
  )
}

function preloadWalletSdk() {
  void loadWeb3Module().catch(() => undefined)
}
