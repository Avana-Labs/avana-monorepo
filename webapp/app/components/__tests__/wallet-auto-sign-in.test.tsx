import { act, cleanup, render } from "@testing-library/react"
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
  /** A Get Started click (the wallet gate's connect) the controls have not taken yet. */
  autoOpen: false,
  openRequest: 0,
  sessionWallet: null as string | null,
  switchChain: vi.fn(async () => true),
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
    switchToTargetChain: state.switchChain,
  }),
}))
vi.mock("@/app/lib/web3/wallet-gate", () => ({
  useWalletGate: () => ({
    openRequest: state.openRequest,
    consumeAutoOpen: () => {
      const asked = state.autoOpen
      state.autoOpen = false
      return asked
    },
    peekAutoOpen: () => state.autoOpen,
  }),
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => (state.sessionWallet ? { wallet: state.sessionWallet } : null) }))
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
    Object.assign(state, { status: "disconnected", address: undefined, isSignedIn: false, isLoading: false, wrongNetwork: false, autoOpen: false, openRequest: 0, sessionWallet: null })
    state.signIn.mockClear()
    state.switchChain.mockClear()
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

  describe("Get Started on a wallet connected but not signed in", () => {
    /** A Get Started click: the wallet gate's connect, which bumps its open request. */
    const getStarted = (view: { rerender: () => void }) => {
      state.autoOpen = true
      state.openRequest += 1
      view.rerender()
    }

    it("asks for the sign-in once, for a connection restored on reload", async () => {
      state.status = "reconnecting"
      const view = await mount()
      Object.assign(state, { status: "connected", address: "0xAbC" })
      view.rerender()
      expect(state.signIn).not.toHaveBeenCalled()
      getStarted(view)
      view.rerender()
      expect(state.signIn).toHaveBeenCalledTimes(1)
    })

    it("asks again after the first signature was turned down", async () => {
      const view = await mount()
      state.status = "connecting"
      view.rerender()
      Object.assign(state, { status: "connected", address: "0xAbC" })
      view.rerender()
      expect(state.signIn).toHaveBeenCalledTimes(1)
      getStarted(view)
      expect(state.signIn).toHaveBeenCalledTimes(2)
    })

    it("switches a wallet on another chain first, then asks for the sign-in", async () => {
      Object.assign(state, { status: "connected", address: "0xAbC", wrongNetwork: true })
      const view = await mount()
      getStarted(view)
      expect(state.switchChain).toHaveBeenCalledTimes(1)
      expect(state.signIn).not.toHaveBeenCalled()
      state.wrongNetwork = false
      view.rerender()
      expect(state.signIn).toHaveBeenCalledTimes(1)
    })

    it("asks nothing of a wallet already signed in, or while its signature waits", async () => {
      Object.assign(state, { status: "connected", address: "0xAbC", sessionWallet: "0xabc" })
      const view = await mount()
      getStarted(view)
      Object.assign(state, { sessionWallet: null, isLoading: true })
      getStarted(view)
      expect(state.signIn).not.toHaveBeenCalled()
      expect(state.switchChain).not.toHaveBeenCalled()
    })
  })
})
