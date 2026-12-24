import { act, cleanup, render, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  status: "disconnected" as "connecting" | "reconnecting" | "connected" | "disconnected",
  address: undefined as string | undefined,
  isSignedIn: false,
  isLoading: false,
  wrongNetwork: false,
  signIn: vi.fn(async () => undefined),
  reset: vi.fn(),
  disconnect: vi.fn(),
}))

vi.mock("wagmi", () => ({
  useAccount: () => ({ status: state.status, address: state.address }),
  useDisconnect: () => ({ disconnect: state.disconnect }),
}))
vi.mock("connectkit", () => ({
  useSIWE: () => ({ isSignedIn: state.isSignedIn, isLoading: state.isLoading, signIn: state.signIn, reset: state.reset }),
  useModal: () => ({ open: false, setOpen: vi.fn() }),
  ConnectKitButton: { Custom: () => null },
}))
vi.mock("@/app/lib/web3/use-wrong-network", () => ({
  useWrongNetwork: () => ({
    isWrongNetwork: state.wrongNetwork,
    targetChainName: "Ethereum",
    isSwitching: false,
    switchToTargetChain: vi.fn(),
  }),
}))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useWalletGate: () => ({ consumeAutoOpen: () => false, peekAutoOpen: () => false }) }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

async function mount() {
  const { ConnectedWalletControl } = await import("../wallet-control-connected")
  const desktop = render(<ConnectedWalletControl size="desktop" />)
  const mobile = render(<ConnectedWalletControl size="mobile" />)
  return {
    rerender: () => {
      desktop.rerender(<ConnectedWalletControl size="desktop" />)
      mobile.rerender(<ConnectedWalletControl size="mobile" />)
    },
  }
}

describe("wallet auto sign-in", () => {
  beforeEach(() => {
    vi.resetModules()
    Object.assign(state, { status: "disconnected", address: undefined, isSignedIn: false, isLoading: false, wrongNetwork: false })
    state.signIn.mockClear()
    state.reset.mockClear()
    state.disconnect.mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("prompts the SIWE signature once after the user connects, even with two mounted controls", async () => {
    const view = await mount()
    state.status = "connecting"
    view.rerender()
    Object.assign(state, { status: "connected", address: "0xAbC" })
    view.rerender()
    view.rerender()
    expect(state.signIn).toHaveBeenCalledTimes(1)
  })

  it("waits for a wrong-network switch, then prompts", async () => {
    state.wrongNetwork = true
    const view = await mount()
    state.status = "connecting"
    view.rerender()
    Object.assign(state, { status: "connected", address: "0xAbC" })
    view.rerender()
    expect(state.signIn).not.toHaveBeenCalled()
    state.wrongNetwork = false
    view.rerender()
    expect(state.signIn).toHaveBeenCalledTimes(1)
  })

  it("does not prompt when a session is restored on reload or the wallet is already signed in", async () => {
    state.status = "reconnecting"
    const view = await mount()
    Object.assign(state, { status: "connected", address: "0xAbC" })
    view.rerender()
    expect(state.signIn).not.toHaveBeenCalled()

    Object.assign(state, { status: "connecting", isSignedIn: true })
    view.rerender()
    state.status = "connected"
    view.rerender()
    expect(state.signIn).not.toHaveBeenCalled()
  })

  it("drops a pending signature when the wallet switches to another account", async () => {
    Object.assign(state, { status: "connected", address: "0xAbC", isLoading: true })
    const view = await mount()
    view.rerender()
    expect(state.reset).not.toHaveBeenCalled()
    state.address = "0xDeF"
    view.rerender()
    expect(state.reset).toHaveBeenCalledTimes(1)
    expect(state.disconnect).not.toHaveBeenCalled()
  })

  it("ends an unanswered signature but keeps the wallet connected", async () => {
    vi.useFakeTimers()
    const { SIGN_IN_TIMEOUT_MS } = await import("../wallet-control-connected")
    Object.assign(state, { status: "connected", address: "0xAbC", isLoading: true })
    await mount()
    act(() => {
      vi.advanceTimersByTime(SIGN_IN_TIMEOUT_MS - 1)
    })
    expect(state.reset).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(state.reset).toHaveBeenCalledTimes(1)
    expect(state.disconnect).not.toHaveBeenCalled()
  })

  // Josue, 24 Dec: the SIWE provider is "loading" for a moment as the SDK starts, with no wallet connected yet; the
  // onboarding button read that as a waiting signature and flashed grey "Confirm in wallet" before the modal opened.
  it("tells the page a signature waits only once a wallet is connected", async () => {
    Object.assign(state, { status: "disconnected", isLoading: true })
    const view = await mount()
    const { useSiweSigning } = await import("@/app/lib/siwe/signing-state")
    const signing = renderHook(() => useSiweSigning())
    expect(signing.result.current).toBe(false)
    Object.assign(state, { status: "connected", address: "0xAbC" })
    act(() => view.rerender())
    signing.rerender()
    expect(signing.result.current).toBe(true)
  })
})
