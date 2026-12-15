import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// Passthrough translator with {chain} placeholder support, mirroring translate().
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

const state = {
  isWrongNetwork: false,
  targetChainName: "Ethereum",
  targetChainId: 1,
  isSwitching: false,
  switchError: null as string | null,
  switchToTargetChain: vi.fn(),
}

vi.mock("@/app/lib/web3/use-wrong-network", () => ({
  useWrongNetwork: () => state,
}))

// The banner only reaches wagmi (useWrongNetwork) once the wallet SDK is mounted. Drive the
// gate's `active` flag per-test so we can assert both the mounted UI and the deferred no-op.
const gate = { active: true }
vi.mock("@/app/lib/web3/wallet-gate", () => ({
  useWalletGate: () => gate,
}))

import { WrongNetworkBanner } from "../wrong-network-banner"
import { WrongNetworkBannerInner } from "../wrong-network-banner-inner"

function reset() {
  state.isWrongNetwork = false
  state.isSwitching = false
  state.switchError = null
  state.switchToTargetChain = vi.fn()
  gate.active = true
}

describe("WrongNetworkBanner (gate gating)", () => {
  afterEach(() => {
    cleanup()
    reset()
  })

  it("renders nothing while the wallet SDK is not mounted (guest / deferred)", () => {
    reset()
    gate.active = false
    state.isWrongNetwork = true
    const { container } = render(<WrongNetworkBanner />)
    expect(container.firstChild).toBeNull()
  })

  it("registers a portal slot for the SDK runtime once the wallet SDK is active", async () => {
    reset()
    state.isWrongNetwork = true
    const { container } = render(<WrongNetworkBanner />)
    // The body lives in the wallet runtime (a sibling of the app tree) and is portalled into
    // this slot, so the app tree only ever contains the slot element itself.
    expect(container.firstChild).not.toBeNull()
    const { useWalletSlots } = await import("@/app/lib/web3/wallet-slots")
    function Probe() {
      const slots = useWalletSlots()
      return <output>{slots.map((s) => s.kind).join(",")}</output>
    }
    render(<Probe />)
    expect(await screen.findByText("wrong-network-banner")).toBeInTheDocument()
  })
})

describe("WrongNetworkBannerInner", () => {
  afterEach(() => {
    cleanup()
    reset()
  })

  it("renders nothing and asks for no switch on the correct network", () => {
    reset()
    const { container } = render(<WrongNetworkBannerInner />)
    expect(container.firstChild).toBeNull()
    expect(state.switchToTargetChain).not.toHaveBeenCalled()
  })

  it("shows no banner on the wrong network and asks the wallet to switch once", () => {
    reset()
    state.isWrongNetwork = true
    const { container, rerender } = render(<WrongNetworkBannerInner />)
    expect(container.firstChild).toBeNull()
    expect(screen.queryByTestId("wrong-network-banner")).toBeNull()
    rerender(<WrongNetworkBannerInner />)
    expect(state.switchToTargetChain).toHaveBeenCalledTimes(1)
  })
})
