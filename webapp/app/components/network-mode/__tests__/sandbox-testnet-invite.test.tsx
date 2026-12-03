import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() },
}))
const wallet = vi.hoisted(() => ({ token: null as { wallet: string } | null, modalOpen: false }))
const getStarted = vi.hoisted(() => vi.fn())
const markGetStartedIntent = vi.hoisted(() => vi.fn())

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => "/lend",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => getStarted, markGetStartedIntent }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => wallet.token }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useOptionalWalletGate: () => ({ modalOpen: wallet.modalOpen }) }))

import { NetworkNoticeSlot } from "../network-notice"
import { SandboxTestnetInvite, TESTNET_INVITE_RECHECK_MS } from "../sandbox-testnet-invite"
import { finishNetworkSwitch, NetworkModeProvider, networkSwitchState } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import {
  resetTryTestnetForTests,
  SANDBOX_SINCE_STORAGE_KEY,
  TESTNET_INVITE_AFTER_MS,
  TESTNET_INVITE_STORAGE_KEY,
} from "@/app/lib/network-mode/try-testnet"

function Chrome({ mode }: { mode: NetworkModeId }) {
  return (
    <NetworkModeProvider mode={mode}>
      <NetworkNoticeSlot />
      <SandboxTestnetInvite />
    </NetworkModeProvider>
  )
}

/** Runs the invitation's clock to `ms`, then lets the card's chunk load on real timers. */
async function waitInSandbox(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms)
  })
  vi.useRealTimers()
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
  sessionStorage.clear()
  localStorage.clear()
  document.cookie = "avana_network_mode=; max-age=0; path=/"
  wallet.token = null
  wallet.modalOpen = false
  getStarted.mockReset()
  markGetStartedIntent.mockReset()
  nav.router.refresh.mockReset()
  nav.router.push.mockReset()
  resetTryTestnetForTests()
})

afterEach(() => {
  cleanup()
  act(() => finishNetworkSwitch())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  document.querySelectorAll("[data-test-dialog]").forEach((node) => node.remove())
})

describe("Sandbox notice: try the real testnet", () => {
  it("offers Ethereum Sepolia from the Sandbox notice, switches there and opens connect once it lands", () => {
    const view = render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Ethereum Sepolia/ }))

    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia", from: "sandbox" })
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    expect(getStarted).not.toHaveBeenCalled()
    expect(localStorage.getItem(TESTNET_INVITE_STORAGE_KEY)).toBe("accepted")

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(getStarted).toHaveBeenCalledTimes(1)
    // Connect opens once, not on every later render.
    view.rerender(<Chrome mode="ethereum-sepolia" />)
    expect(getStarted).toHaveBeenCalledTimes(1)
  })

  it("switches a wallet already signed in without opening connect; the gate opens onboarding if needed", () => {
    wallet.token = { wallet: "0xabc0000000000000000000000000000000000001" }
    const view = render(<Chrome mode="sandbox" />)
    fireEvent.click(screen.getByRole("button", { name: /Try the real testnet on Ethereum Sepolia/ }))
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia" })
    expect(markGetStartedIntent).toHaveBeenCalledTimes(1)

    view.rerender(<Chrome mode="ethereum-sepolia" />)
    act(() => finishNetworkSwitch())
    expect(getStarted).not.toHaveBeenCalled()
  })

  it("is not offered on a chain network", () => {
    render(<Chrome mode="ethereum-sepolia" />)
    expect(screen.getByTestId("network-notice")).toBeInTheDocument()
    expect(screen.queryByTestId("network-notice-try-testnet")).toBeNull()
  })
})

describe("Sandbox invitation to the real testnet", () => {
  it("shows once after about a minute and a half in Sandbox, focused, and a dismissal is final", async () => {
    vi.useFakeTimers()
    const view = render(<Chrome mode="sandbox" />)
    await act(async () => {
      vi.advanceTimersByTime(TESTNET_INVITE_AFTER_MS - 1_000)
    })
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()

    await waitInSandbox(1_000)
    const card = await screen.findByTestId("sandbox-testnet-invite")
    expect(card).toHaveTextContent("You've spent some time in Sandbox.")
    expect(card).toHaveTextContent("Try the real testnet on Ethereum Sepolia: every action is a real transaction.")
    expect(card.contains(document.activeElement)).toBe(true)
    expect(card.className).toContain("motion-reduce:animate-none")

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()
    expect(localStorage.getItem(TESTNET_INVITE_STORAGE_KEY)).toBe("dismissed")

    view.unmount()
    vi.useFakeTimers()
    render(<Chrome mode="sandbox" />)
    await act(async () => {
      vi.advanceTimersByTime(TESTNET_INVITE_AFTER_MS * 2)
    })
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()
  })

  it("closes on Escape as a dismissal, and keeps the Sandbox notice", async () => {
    vi.useFakeTimers()
    render(<Chrome mode="sandbox" />)
    await waitInSandbox(TESTNET_INVITE_AFTER_MS)
    const card = await screen.findByTestId("sandbox-testnet-invite")
    fireEvent.keyDown(card, { key: "Escape" })
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()
    expect(localStorage.getItem(TESTNET_INVITE_STORAGE_KEY)).toBe("dismissed")
    expect(screen.getByTestId("network-notice")).toBeInTheDocument()
  })

  it("enters the real experience: Ethereum Sepolia, never Base Sepolia", async () => {
    vi.useFakeTimers()
    render(<Chrome mode="sandbox" />)
    await waitInSandbox(TESTNET_INVITE_AFTER_MS)
    fireEvent.click(await screen.findByRole("button", { name: "Enter the real experience" }))
    expect(networkSwitchState()).toMatchObject({ target: "ethereum-sepolia" })
    expect(localStorage.getItem(TESTNET_INVITE_STORAGE_KEY)).toBe("accepted")
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()
  })

  it("keeps its clock across a reload", async () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SANDBOX_SINCE_STORAGE_KEY, String(Date.now() - (TESTNET_INVITE_AFTER_MS - 2_000)))
    render(<Chrome mode="sandbox" />)
    await waitInSandbox(2_000)
    expect(await screen.findByTestId("sandbox-testnet-invite")).toBeInTheDocument()
  })

  it("never shows after a visit to a Sepolia network", async () => {
    const sepolia = render(<Chrome mode="base-sepolia" />)
    sepolia.unmount()
    expect(localStorage.getItem(TESTNET_INVITE_STORAGE_KEY)).toBe("visited")

    vi.useFakeTimers()
    render(<Chrome mode="sandbox" />)
    await act(async () => {
      vi.advanceTimersByTime(TESTNET_INVITE_AFTER_MS * 2)
    })
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()
  })

  it("never shows while a wallet is signed in", async () => {
    wallet.token = { wallet: "0xabc0000000000000000000000000000000000001" }
    vi.useFakeTimers()
    render(<Chrome mode="sandbox" />)
    await act(async () => {
      vi.advanceTimersByTime(TESTNET_INVITE_AFTER_MS + TESTNET_INVITE_RECHECK_MS * 3)
    })
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()
  })

  it("waits while another dialog or the wallet's connect is open, then shows", async () => {
    const other = document.createElement("div")
    other.setAttribute("role", "dialog")
    other.setAttribute("data-test-dialog", "")
    document.body.appendChild(other)
    vi.useFakeTimers()
    render(<Chrome mode="sandbox" />)
    await act(async () => {
      vi.advanceTimersByTime(TESTNET_INVITE_AFTER_MS + TESTNET_INVITE_RECHECK_MS)
    })
    expect(screen.queryByTestId("sandbox-testnet-invite")).toBeNull()

    other.remove()
    await waitInSandbox(TESTNET_INVITE_RECHECK_MS)
    expect(await screen.findByTestId("sandbox-testnet-invite")).toBeInTheDocument()
  })
})
