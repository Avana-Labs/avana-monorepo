import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useEffect, type ComponentProps, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * M32: a light/dark switch must only swap the theme's classes and variables. Nothing under the providers remounts, in
 * Sandbox or in a chain mode, and a connected, signed-in wallet stays as it is.
 */

const mounts = vi.hoisted(() => ({ page: 0, pageUnmounts: 0, wallet: 0, walletUnmounts: 0 }))
const wallet = vi.hoisted(() => ({
  account: "0x00000000000000000000000000000000000a11ce" as `0x${string}`,
  chainId: 0,
  /** The mode each render handed ConnectKit. */
  modes: [] as unknown[],
  signOut: vi.fn(async () => true),
  createMessage: vi.fn(() => "message"),
  verifyMessage: vi.fn(async () => true),
}))
const probe = vi.hoisted(() => ({
  renders: 0,
  status: "",
  address: undefined as string | undefined,
  signedIn: false,
  config: null as unknown,
}))
const reader = vi.hoisted(() => ({ renders: 0 }))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/header", () => ({ Header: () => <header data-testid="site-header" /> }))
vi.mock("@/app/components/wrong-network-banner", () => ({ WrongNetworkBanner: () => null }))
vi.mock("@/app/lib/sandbox-mode/reads", () => ({ getSandboxEngine: () => Promise.resolve(), warmSandboxEngine: vi.fn() }))
// The bell's digest (CriticalMomentBanner, loaded lazily) reads the Sandbox client: none here, so it reads nothing.
vi.mock("@/app/lib/sandbox-mode/convex-client", () => ({ resetSandboxConvexClient: vi.fn(), getSandboxConvexClient: () => null }))
vi.mock("@/app/lib/sandbox-mode/sandbox-session-providers", () => ({
  SandboxSessionProviders: ({ children }: { children: ReactNode }) => children,
}))
vi.mock("@/app/components/chain-session-tree", () => ({
  ChainSessionProviders: ({ children }: { children: ReactNode }) => children,
}))
// The header's wallet controls are portalled in by the runtime; the provider is what is under test.
vi.mock("@/app/components/wallet-control-connected", () => ({ ConnectedWalletControl: () => null }))
vi.mock("@/app/components/wrong-network-banner-inner", () => ({ WrongNetworkBannerInner: () => null }))
// SIWE against a stub backend that reports the wallet signed in. A sign-out or a new signature lands on these spies.
vi.mock("@/app/lib/siwe/connectkit-siwe", () => ({
  setConnectedWalletReader: () => undefined,
  siweConfig: {
    getNonce: async () => "nonce",
    createMessage: wallet.createMessage,
    verifyMessage: wallet.verifyMessage,
    getSession: async () => ({ address: wallet.account, chainId: wallet.chainId }),
    signOut: wallet.signOut,
  },
}))
vi.mock("connectkit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("connectkit")>()
  const { createElement } = await import("react")
  const { mock } = await import("wagmi")
  return {
    ...actual,
    // ConnectKit's own default config, with a mocked wallet in place of the browser's wallets and WalletConnect.
    getDefaultConfig: (parameters: Parameters<typeof actual.getDefaultConfig>[0]) =>
      actual.getDefaultConfig({ ...parameters, connectors: [mock({ accounts: [wallet.account] as const })] }),
    // The real provider, recording the mode it is handed.
    ConnectKitProvider: (props: ComponentProps<typeof actual.ConnectKitProvider>) => {
      wallet.modes.push(props.mode)
      return createElement(actual.ConnectKitProvider, props)
    },
  }
})

import { useSIWE } from "connectkit"
import { useAccount, useConfig } from "wagmi"
import { connect } from "wagmi/actions"
import { ConditionalSiteChrome } from "@/app/components/conditional-site-chrome"
import { ThemeProvider, useTheme } from "@/app/components/theme-provider"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { WalletGateProvider } from "@/app/lib/web3/wallet-gate"
import { wagmiConfig, Web3Provider } from "@/app/lib/web3/web3-provider"
import { useWrongNetworkState } from "@/app/lib/web3/wrong-network-context"

const STORAGE_KEY = "theme-switch-no-remount"

const guard = () => document.head.querySelector('[data-avana-theme-transition="true"]')

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <button type="button" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      Toggle theme
    </button>
  )
}

/** Switches the theme and checks the guard held for the frames the new theme paints in. */
async function switchTheme(to: "light" | "dark") {
  fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }))
  expect(document.documentElement.classList.contains("dark")).toBe(to === "dark")
  const style = guard()
  expect(style).not.toBeNull()
  expect(style?.textContent).toContain("transition-property: none !important")
  // The cause of M32: `animation: none` here cancelled every animation and lifting it started each again, so the
  // fade of a page tree a network switch mounted played again on each theme switch.
  expect(style?.textContent).not.toContain("animation")
  await waitFor(() => expect(guard()).toBeNull())
}

function Page() {
  useEffect(() => {
    mounts.page += 1
    return () => {
      mounts.pageUnmounts += 1
    }
  }, [])
  return <main data-testid="page" />
}

function App({ mode }: { mode: NetworkModeId }) {
  return (
    <NetworkModeProvider mode={mode}>
      <ThemeProvider defaultTheme="light" storageKey={STORAGE_KEY}>
        <ThemeToggle />
        <ConditionalSiteChrome>
          <Page />
        </ConditionalSiteChrome>
      </ThemeProvider>
    </NetworkModeProvider>
  )
}

/** The keyed page tree a network switch mounts again. */
const pageTree = () => screen.getByTestId("page").parentElement

/** Reads wagmi and SIWE inside the wallet runtime, counting renders and mounts. */
function WalletProbe() {
  const { status, address } = useAccount()
  const config = useConfig()
  const siwe = useSIWE()
  probe.renders += 1
  probe.status = status
  probe.address = address
  probe.signedIn = siwe.isSignedIn
  probe.config = config
  useEffect(() => {
    mounts.wallet += 1
    return () => {
      mounts.walletUnmounts += 1
    }
  }, [])
  return null
}

/** The app tree's reader of the runtime's wrong-network state (the action pages' submit guard reads it so). */
function WrongNetworkReader() {
  useWrongNetworkState()
  reader.renders += 1
  return null
}

describe("a theme switch swaps classes only (M32)", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    // A developer build with Anvil's deployment data, so its pages render (NS2).
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
    window.localStorage.clear()
    sessionStorage.clear()
    document.documentElement.classList.remove("dark")
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    })
    Object.assign(mounts, { page: 0, pageUnmounts: 0, wallet: 0, walletUnmounts: 0 })
  })

  afterEach(() => {
    cleanup()
    document.head.querySelectorAll('[data-avana-theme-transition="true"]').forEach((node) => node.remove())
    document.documentElement.classList.remove("dark")
    vi.unstubAllEnvs()
  })

  it("keeps the page tree mounted in Sandbox, the mode the tab opened on", async () => {
    render(<App mode="sandbox" />)
    await waitFor(() => expect(guard()).toBeNull())
    const page = screen.getByTestId("page")
    expect(pageTree()?.className).not.toContain("network-mode-enter")

    await switchTheme("dark")
    await switchTheme("light")

    expect(screen.getByTestId("page")).toBe(page)
    expect(mounts).toMatchObject({ page: 1, pageUnmounts: 0 })
  })

  it("keeps the page tree mounted on Anvil after an in-place switch, and leaves the switch's fade alone", async () => {
    const view = render(<App mode="sandbox" />)
    // The switch lands: the page tree mounts again for Anvil and carries the fade it entered with.
    view.rerender(<App mode="anvil" />)
    expect(mounts).toMatchObject({ page: 2, pageUnmounts: 1 })
    const tree = pageTree()
    expect(tree?.className).toContain("network-mode-enter")
    await waitFor(() => expect(guard()).toBeNull())
    const page = screen.getByTestId("page")

    await switchTheme("dark")
    await switchTheme("light")

    // The same tree and page: the fade stays applied to the element it already ran on, and no guard cancelled it.
    expect(pageTree()).toBe(tree)
    expect(screen.getByTestId("page")).toBe(page)
    expect(mounts).toMatchObject({ page: 2, pageUnmounts: 1 })
  })

  it("keeps a connected, signed-in wallet's runtime mounted on Anvil and only hands ConnectKit the new mode", async () => {
    wallet.chainId = wagmiConfig.chains[0].id
    const statuses: string[] = []
    const stopStatuses = wagmiConfig.subscribe(
      (state) => state.status,
      (status) => {
        statuses.push(status)
      },
    )
    render(
      <NetworkModeProvider mode="anvil">
        <ThemeProvider defaultTheme="light" storageKey={STORAGE_KEY}>
          <WalletGateProvider>
            <ThemeToggle />
            <WrongNetworkReader />
            <Web3Provider>
              <WalletProbe />
            </Web3Provider>
          </WalletGateProvider>
        </ThemeProvider>
      </NetworkModeProvider>,
    )

    // wagmi looks for a saved connection on mount and finds none; then the mocked wallet connects and SIWE signs in.
    await waitFor(() => expect(statuses.at(-1)).toBe("disconnected"))
    const connector = wagmiConfig.connectors.find((candidate) => candidate.id === "mock")
    if (!connector) throw new Error("The mocked wallet is not in the wagmi config.")
    await act(async () => {
      await connect(wagmiConfig, { connector })
    })
    await waitFor(() => expect(probe.status).toBe("connected"))
    await waitFor(() => expect(probe.signedIn).toBe(true))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(wallet.modes.at(-1)).toBe("light")
    const before = { renders: probe.renders, reader: reader.renders, statuses: statuses.length, config: probe.config }

    await switchTheme("dark")
    await act(async () => {})
    expect(wallet.modes.at(-1)).toBe("dark")
    await switchTheme("light")
    await act(async () => {})
    expect(wallet.modes.at(-1)).toBe("light")

    // Nothing under the wallet runtime mounted again, and the wallet is as it was: connected, signed in, same config.
    expect(mounts).toMatchObject({ wallet: 1, walletUnmounts: 0 })
    expect(probe.status).toBe("connected")
    expect(probe.address?.toLowerCase()).toBe(wallet.account)
    expect(probe.signedIn).toBe(true)
    expect(probe.config).toBe(before.config)
    expect(probe.config).toBe(wagmiConfig)
    expect(statuses).toHaveLength(before.statuses)
    expect(wallet.signOut).not.toHaveBeenCalled()
    expect(wallet.createMessage).not.toHaveBeenCalled()
    expect(wallet.verifyMessage).not.toHaveBeenCalled()
    // Only ConnectKit took the switch: wagmi and SIWE were not rendered again, and the page's readers of the
    // runtime's wrong-network state were not either.
    expect(probe.renders).toBe(before.renders)
    expect(reader.renders).toBe(before.reader)

    stopStatuses()
  })
})
