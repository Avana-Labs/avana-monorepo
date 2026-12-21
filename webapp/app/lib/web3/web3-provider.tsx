"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useTheme } from "@/app/components/theme-provider"
import { ConnectedWalletControl } from "@/app/components/wallet-control-connected"
import { WrongNetworkBannerInner } from "@/app/components/wrong-network-banner-inner"
import { useWalletSlots } from "@/app/lib/web3/wallet-slots"
import type { Chain } from "viem"
import { WagmiProvider, createConfig, useAccount, useDisconnect } from "wagmi"
import { chainTransport, READ_MULTICALL_BATCH, withMulticall } from "@/app/lib/chain/public-client"
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { getAccount } from "wagmi/actions"
import { ConnectKitProvider, SIWEProvider, getDefaultConfig, useModal, useSIWE } from "connectkit"
import { setConnectedWalletReader, siweConfig } from "@/app/lib/siwe/connectkit-siwe"
import { getSiweSession, parkSiweSession, parkedSiweWallet } from "@/app/lib/siwe/auth-store"
import { shouldParkSignIn } from "@/app/lib/siwe/parked"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"
import { APP_CHAINS } from "@/app/lib/web3/target-chain"
import { useWalletGate } from "@/app/lib/web3/wallet-gate"
import { useWrongNetwork } from "@/app/lib/web3/use-wrong-network"
import { publishWrongNetworkState, WrongNetworkStateProvider } from "@/app/lib/web3/wrong-network-context"
import { clearWalletDisconnectRequest, useWalletDisconnectRequested } from "@/app/lib/web3/wallet-disconnect-request"

const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? ""
// The headless QA harness seeds a SIWE token without a live wagmi connection, so the
// SIWE provider must not auto-sign-out on "disconnect" in that mode.

// WalletConnect logs a warning (and silently overrides metadata.url) whenever the
// configured URL differs from the actual page origin. Deriving it from the runtime
// origin keeps local/preview/prod each matching their own page. This module is
// client-only ("use client"), but createConfig also runs during SSR/prerender where
// window is undefined — fall back to the canonical production origin there.
export function resolveAppOrigin() {
  if (typeof window !== "undefined") return window.location.origin
  return "https://avana.cc"
}

const appOrigin = resolveAppOrigin()

/**
 * ConnectKit's recommended config (Family getDefaultConfig). It wires WalletConnect via
 * the project id, registers the mainstream wallets, and offers the Coinbase Smart Wallet
 * (`smartWalletOnly`) with its telemetry off: the SDK otherwise loads an analytics script on
 * every page, for people who never pick Coinbase too, whose cookie and blocked beacon
 * (cca-lite.coinbase.com) fill the browser's Issues tab (S7-108). The Aave Account
 * connector (which preloads an app.family.co iframe) is opt-in and left off.
 */
/** The app's chains, each naming Multicall3 so the wallet's contract reads can share one call. */
const WAGMI_CHAINS = APP_CHAINS.map(withMulticall) as [Chain, ...Chain[]]

export const wagmiConfig = createConfig(
  getDefaultConfig({
    appName: "Avana",
    appDescription: "Borrow against LP positions, lend and swap on Avana.",
    appUrl: appOrigin,
    appIcon: `${appOrigin}/avana-icon.png`,
    walletConnectProjectId,
    coinbaseWalletPreference: { options: "smartWalletOnly", telemetry: false },
    // Ethereum and Base of this network (ids and RPCs from env), each over its own transport.
    // SPEED (17 Dec): the wallet's reads (balances, allowances, positions) share one request per frame, as the
    // app's own read client does (lib/chain/public-client): one Multicall3 call inside one JSON-RPC batch.
    chains: WAGMI_CHAINS,
    transports: Object.fromEntries(WAGMI_CHAINS.map((chain) => [chain.id, chainTransport(chain.id, chain.rpcUrls.default.http[0])])),
    batch: { multicall: READ_MULTICALL_BATCH },
    // Hydrate wallet state on the client so static generation is preserved.
    ssr: true,
    // The @aave/account connector eagerly calls AaveAccountSdk.connect(), which throws
    // "EIP1193 provider connection timeout" and stalls the ConnectKit transition when no
    // Aave wallet is present. We don't need it — the mainstream wallets + WalletConnect
    // (which covers hundreds of wallets) are enough. Keep EIP-6963 discovery enabled:
    // desktop extensions announce their injected providers through it, and disabling it
    // makes ConnectKit fall back to WalletConnect QR/deep-link flows.
    enableAaveAccount: false,
    multiInjectedProviderDiscovery: true,
  }),
)

// The sign-in kept after a disconnect is read back only for the wallet connected now (#40).
setConnectedWalletReader(() => getAccount(wagmiConfig).address)

/**
 * Keep the wallet overlay compositor-cheap. ConnectKit 1.9.x still animates the modal with
 * older framer-motion transitions, and any live backdrop blur behind those transitions causes
 * visible ghosting / frame drops while switching wallet screens.
 */
const connectKitTheme = {
  "--ck-overlay-background": "rgba(7, 9, 12, 0.72)",
  "--ck-overlay-backdrop-filter": "none",
} as const

/**
 * Mirrors ConnectKit's modal open/closed state out to the always-on wallet gate, so the
 * header can read it without needing wagmi. (Auto-opening the modal after a "Connect" intent
 * is handled in `ConnectedWalletControl` via ConnectKit's own `show`, which reliably routes
 * to the connect screen — `useModal().setOpen(true)` does not.)
 */
function WalletGateBridge() {
  const { open, setOpen } = useModal()
  const { setModalOpen } = useWalletGate()
  const isSignedIn = Boolean(useSIWE()?.isSignedIn)
  const wasSignedIn = useRef(isSignedIn)

  useEffect(() => {
    setModalOpen(open)
  }, [open, setModalOpen])

  useEffect(() => {
    const justSignedIn = isSignedIn && !wasSignedIn.current
    wasSignedIn.current = isSignedIn
    if (justSignedIn && open) setOpen(false)
  }, [isSignedIn, open, setOpen])

  return null
}

/**
 * Runs a disconnect the account panel asked for before this SDK mounted (`wallet-disconnect-request.ts`): once wagmi
 * has restored the saved connection it disconnects it. A wallet with nothing to restore, or a new connect started in
 * the meantime, drops the ask.
 */
function WalletDisconnectBridge() {
  const requested = useWalletDisconnectRequested()
  const { status } = useAccount()
  const { disconnect } = useDisconnect()
  const sawRestore = useRef(false)
  useEffect(() => {
    if (status === "reconnecting") sawRestore.current = true
    if (!requested) return
    if (status === "connected") {
      clearWalletDisconnectRequest()
      disconnect()
    } else if (status === "connecting" || (status === "disconnected" && sawRestore.current)) {
      clearWalletDisconnectRequest()
    }
  }, [disconnect, requested, status])
  return null
}

/**
 * Publishes wagmi-backed wrong-network state into the wagmi-free context that the action-page
 * submit guard reads. Runs only inside the mounted provider, so the guard stays wagmi-free
 * (and inert) for guests who never load the wallet SDK.
 */
function WrongNetworkBridge({ children }: { children: ReactNode }) {
  const state = useWrongNetwork()
  // The app tree is a sibling, not a descendant, so publish to the store as well as context.
  useEffect(() => {
    publishWrongNetworkState(state)
  }, [state])
  useEffect(() => () => publishWrongNetworkState(null), [])
  return <WrongNetworkStateProvider value={state}>{children}</WrongNetworkStateProvider>
}

/** Renders the wagmi-backed components into the slots the app tree registered (see wallet-slots). */
function WalletSlotPortals() {
  const slots = useWalletSlots()
  return (
    <>
      {slots.map((slot) =>
        createPortal(
          slot.kind === "wrong-network-banner" ? (
            <WrongNetworkBannerInner />
          ) : (
            <ConnectedWalletControl size={slot.kind === "wallet-control-mobile" ? "mobile" : "desktop"} />
          ),
          slot.element,
          slot.id,
        ),
      )}
    </>
  )
}

/**
 * Reconnecting the wallet a disconnect parked (#40): ConnectKit reads its session again, which restores the kept sign-in
 * without a new signature. ConnectKit reads it on its own only on load, after a sign-out and every 5 minutes.
 */
function ParkedSessionResumeBridge() {
  const { address } = useAccount()
  const queryClient = useQueryClient()
  useEffect(() => {
    if (address && parkedSiweWallet() === address.toLowerCase()) {
      void queryClient.invalidateQueries({ queryKey: ["ckSiweSession"] })
    }
  }, [address, queryClient])
  return null
}

/**
 * A sign-in with no wallet behind it is parked (#40): the page paints a signed-in wallet from its session cookie before
 * the wallet SDK loads, so when wagmi then finishes (re)connecting and finds no wallet, the page signs out at once
 * instead of showing that wallet's figures to whoever uses the browser next. Reconnecting the same wallet resumes it.
 */
function NoWalletSignOutBridge() {
  const { status } = useAccount()
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (shouldParkSignIn(previous.current, status, getSiweSession() != null)) parkSiweSession()
    previous.current = status
  }, [status])
  return null
}

/** The whole wallet runtime, mounted once as a sibling of the app by `Web3ProviderBoundary`. */
export function Web3Runtime() {
  return (
    <Web3Provider>
      <WalletSlotPortals />
    </Web3Provider>
  )
}

/**
 * ConnectKit in the app's resolved theme (from our custom ThemeProvider — next-themes is NOT mounted), so the wallet
 * modal matches the in-app light/dark toggle instead of ConnectKit's OS-following default. resolvedTheme is always
 * "light" | "dark".
 *
 * Only this component reads the theme: a light/dark switch hands ConnectKit its new `mode` prop, and only ConnectKit and
 * the components reading its context render again. wagmi, React Query and SIWE are not rendered again, and `children`
 * keeps its elements, so nothing remounts and the wallet stays connected and signed in (M32).
 */
function ThemedConnectKitProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  return (
    <ConnectKitProvider
      mode={resolvedTheme}
      customTheme={connectKitTheme}
      options={{
        enforceSupportedChains: false,
        reducedMotion: true,
        overlayBlur: 0,
        // The root already reserves a stable scrollbar gutter. ConnectKit's default
        // body padding adds a second scrollbar-width compensation and shifts the entire
        // page horizontally whenever the wallet modal opens.
        avoidLayoutShift: false,
        disclaimer: (
          <>
            By connecting your wallet you agree to the{" "}
            <a href={AVANA_EXTERNAL_LINKS.terms} target="_blank" rel="noopener noreferrer">
              Terms of Service
            </a>{" "}
            and{" "}
            <a href={AVANA_EXTERNAL_LINKS.privacy} target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </a>
          </>
        ),
      }}
    >
      {children}
    </ConnectKitProvider>
  )
}

export function Web3Provider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient())
  const connectKit = (
    <ThemedConnectKitProvider>
      <WalletGateBridge />
      <WalletDisconnectBridge />
      {IS_DEV_SHORTCUT_MODE ? null : <ParkedSessionResumeBridge />}
      {IS_DEV_SHORTCUT_MODE ? null : <NoWalletSignOutBridge />}
      <WrongNetworkBridge>{children}</WrongNetworkBridge>
    </ThemedConnectKitProvider>
  )

  return (
    // No reconnectOnMount override: wagmi restores the wallet session on reload, so a
    // connected/signed-in wallet survives a refresh instead of appearing signed out.
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        {IS_DEV_SHORTCUT_MODE ? (
          connectKit
        ) : (
          <SIWEProvider {...siweConfig} signOutOnDisconnect signOutOnAccountChange>
            {connectKit}
          </SIWEProvider>
        )}
      </QueryClientProvider>
    </WagmiProvider>
  )
}
