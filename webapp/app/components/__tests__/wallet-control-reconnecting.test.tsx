import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x3744000000000000000000000000000000d8dd00"
const state = vi.hoisted(() => ({ token: null as { wallet: string } | null, status: "reconnecting" }))

vi.mock("wagmi", () => ({
  useAccount: () => ({ status: state.status, address: undefined }),
  useDisconnect: () => ({ disconnect: vi.fn() }),
}))
vi.mock("connectkit", () => ({
  useSIWE: () => ({ isSignedIn: false, isLoading: false }),
  ConnectKitButton: {
    Custom: ({ children }: { children: (props: { isConnected: boolean }) => ReactNode }) => children({ isConnected: false }),
  },
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => state.token }))
vi.mock("@/app/lib/web3/use-wrong-network", () => ({ useWrongNetwork: () => ({ isWrongNetwork: false }) }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useWalletGate: () => ({ consumeAutoOpen: () => false }) }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/site-chrome/account-panel", () => ({
  AccountPanelMenu: ({ address }: { address: string }) => <button>{address}</button>,
}))
vi.mock("@/app/components/site-chrome/connect-wallet-panel", () => ({
  ConnectWalletPanel: ({ children }: { children: ReactNode }) => children,
}))

import { ConnectedWalletControl } from "../wallet-control-connected"

afterEach(cleanup)

// S7-07: after a full page load the header read "Connect" for about 3 s, though the wallet was signed in.
describe("the header while the wallet is being restored", () => {
  it("keeps the signed-in wallet's pill", () => {
    state.token = { wallet: WALLET }
    render(<ConnectedWalletControl size="desktop" />)
    expect(screen.getByRole("button").textContent).toBe(WALLET)
  })

  it("is Connect once there is no session", () => {
    state.token = null
    state.status = "disconnected"
    render(<ConnectedWalletControl size="desktop" />)
    expect(screen.getByRole("button").textContent).not.toBe(WALLET)
  })
})
