import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  status: "disconnected" as "connecting" | "reconnecting" | "connected" | "disconnected",
  modalOpen: false,
}))

vi.mock("wagmi", () => ({
  useAccount: () => ({ status: state.status, address: undefined }),
  useDisconnect: () => ({ disconnect: vi.fn() }),
}))
vi.mock("connectkit", () => ({
  useSIWE: () => ({ isSignedIn: false, isLoading: false, signIn: vi.fn(), reset: vi.fn() }),
  useModal: () => ({ open: state.modalOpen, setOpen: vi.fn() }),
  ConnectKitButton: {
    Custom: ({ children }: { children: (props: { isConnected: boolean }) => ReactNode }) => <>{children({ isConnected: false })}</>,
  },
}))
vi.mock("@/app/lib/web3/use-wrong-network", () => ({
  useWrongNetwork: () => ({ isWrongNetwork: false, targetChainName: "Ethereum", isSwitching: false, switchToTargetChain: vi.fn() }),
}))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useWalletGate: () => ({ consumeAutoOpen: () => false }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => null }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe("wallet connect button label", () => {
  beforeEach(() => {
    vi.resetModules()
    Object.assign(state, { status: "disconnected", modalOpen: false })
  })
  afterEach(cleanup)

  it("keeps Get Started while the wallet list is open and no wallet is picked", async () => {
    state.modalOpen = true
    const { ConnectedWalletControl } = await import("../wallet-control-connected")
    render(<ConnectedWalletControl size="desktop" />)
    const button = screen.getByRole("button")
    expect(button).toHaveAttribute("aria-label", "Get Started")
    expect(button).not.toHaveAttribute("aria-busy")
  })

  it("keeps its words while wagmi says connecting, as after a closed WalletConnect window", async () => {
    Object.assign(state, { status: "connecting", modalOpen: true })
    const { ConnectedWalletControl } = await import("../wallet-control-connected")
    render(<ConnectedWalletControl size="desktop" />)
    expect(screen.getByRole("button")).toHaveAttribute("aria-label", "Get Started")
  })
})
