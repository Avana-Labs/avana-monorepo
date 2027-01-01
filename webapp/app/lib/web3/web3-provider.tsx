"use client"

import { brandAsset } from "@/app/lib/brand-assets"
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
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { connectKitLanguage } from "@/app/lib/web3/connectkit-language"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"
import { APP_CHAINS } from "@/app/lib/web3/target-chain"
import { useWalletGate } from "@/app/lib/web3/wallet-gate"
import { useWrongNetwork } from "@/app/lib/web3/use-wrong-network"
import { publishWrongNetworkState, WrongNetworkStateProvider } from "@/app/lib/web3/wrong-network-context"
import { clearWalletDisconnectRequest, useWalletDisconnectRequested } from "@/app/lib/web3/wallet-disconnect-request"

const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? ""
// The headless test harness seeds a SIWE token without a live wagmi connection, so the SIWE provider must not auto-sign-out on "disconnect" in that mode.

// WalletConnect logs a warning (and silently overrides metadata.url) whenever the configured URL differs from the actual page origin.
export function resolveAppOrigin() {
  if (typeof window !== "undefined") return window.location.origin
  return "https://avana.cc"
}

const appOrigin = resolveAppOrigin()

/** It wires WalletConnect via the project id, registers the mainstream wallets, and offers the Coinbase Smart Wallet (`smartWalletOnly`) with its telemetry off: the SDK otherwise loads an analytics script on every page, for people who never pick Coinbase too, whose cookie and blocked beacon (cca-lite.coinbase.com) fill the browser's Issues tab. */
/** The app's chains, each naming Multicall3 so the wallet's contract reads can share one call. */
const WAGMI_CHAINS = APP_CHAINS.map(withMulticall) as [Chain, ...Chain[]]

export const wagmiConfig = createConfig(
  getDefaultConfig({
    appName: "Avana",
    appDescription: "Borrow against LP positions, lend and swap on Avana.",
    appUrl: appOrigin,
    appIcon: `${appOrigin}${brandAsset("/icon-512.png")}`,
    walletConnectProjectId,
    coinbaseWalletPreference: { options: "smartWalletOnly", telemetry: false },
    // Ethereum and Base of this network (ids and RPCs from env), each over its own transport.
    // SPEED: the wallet's reads (balances, allowances, positions) share one request per frame, as the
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

// The sign-in kept after a disconnect is read back only for the wallet connected now.
setConnectedWalletReader(() => getAccount(wagmiConfig).address)

const connectKitTheme = {
  // The app's own font (Diatype) in the Connect Wallet window, never ConnectKit's default.
  "--ck-font-family": "var(--font-body), sans-serif",
  "--ck-overlay-background": "rgba(7, 9, 12, 0.72)",
  "--ck-overlay-backdrop-filter": "none",
} as const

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

/** Runs only inside the mounted provider, so the guard stays wagmi-free (and inert) for guests who never load the wallet SDK. */
function WrongNetworkBridge({ children }: { children: ReactNode }) {
  const state = useWrongNetwork()
  useEffect(() => {
    publishWrongNetworkState(state)
  }, [state])
  useEffect(() => () => publishWrongNetworkState(null), [])
  return <WrongNetworkStateProvider value={state}>{children}</WrongNetworkStateProvider>
}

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

/** Reconnecting the wallet a disconnect parked: ConnectKit reads its session again, which restores the kept sign-in without a new signature. */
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

/** A sign-in with no wallet behind it is parked: the page paints a signed-in wallet from its session cookie before the wallet SDK loads, so when wagmi then finishes (re)connecting and finds no wallet, the page signs out at once instead of showing that wallet's figures to whoever uses the browser next. */
function NoWalletSignOutBridge() {
  const { status } = useAccount()
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (shouldParkSignIn(previous.current, status, getSiweSession() != null)) parkSiweSession()
    previous.current = status
  }, [status])
  return null
}

export function Web3Runtime() {
  return (
    <Web3Provider>
      <WalletSlotPortals />
    </Web3Provider>
  )
}

/** Only this component reads the theme: a light/dark switch hands ConnectKit its new `mode` prop, and only ConnectKit and the components reading its context render again. wagmi, React Query and SIWE are not rendered again, and `children` keeps its elements, so nothing remounts and the wallet stays connected and signed in. */
function ThemedConnectKitProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const { t, language } = useTranslation()
  return (
    <ConnectKitProvider
      mode={resolvedTheme}
      customTheme={connectKitTheme}
      options={{
        language: connectKitLanguage(language),
        enforceSupportedChains: false,
        reducedMotion: true,
        overlayBlur: 0,
        avoidLayoutShift: false,
        disclaimer: (
          <>
            {t("By connecting your wallet, you agree to the")}{" "}
            <a href={AVANA_EXTERNAL_LINKS.terms} target="_blank" rel="noopener noreferrer">
              {/* The connect screen's own wording for the same link. */}
              {t("Terms & Conditions")}
            </a>{" "}
            {t("and")}{" "}
            <a href={AVANA_EXTERNAL_LINKS.privacy} target="_blank" rel="noopener noreferrer">
              {t("Privacy Policy")}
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
    // No reconnectOnMount override: wagmi restores the wallet session on reload, so a connected/signed-in wallet survives a refresh instead of appearing signed out.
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
