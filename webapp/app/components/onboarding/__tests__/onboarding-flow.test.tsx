import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import type { GrantHoldings } from "@/app/lib/onboarding/grant-progress"
import {
  markEnterTestnetIntent,
  resetTestnetFundingForTests,
  testnetFundingState,
} from "@/app/lib/onboarding/testnet-funding"
import { OnboardingFlow, type OnboardingGateState } from "../onboarding-flow"
import { GuestOnboardingFlow } from "../guest-onboarding-flow"

// The onboarding mutations, keyed by the api reference `useMutation` is called with.
const calls: string[] = []
const beginAnalysis = vi.fn(async () => {
  calls.push("beginAnalysis")
  return "analyzing"
})
const startAnalysis = vi.fn(async () => {
  calls.push("startAnalysis")
  return "eligible"
})
const claim = vi.fn(async (_args: { wallet: string; useExistingFunds?: boolean; network?: string }) => {
  calls.push("finishSetup")
  return { status: "done", allocatedUsd: 0 }
})
const getStarted = vi.fn()
let mode: NetworkModeId | null = "ethereum-sepolia"
// What the wallet read shows of the grant; the card reads it only after the click (a null wallet before).
let holdings: GrantHoldings | undefined
const readWallets: Array<string | null> = []

vi.mock("convex/react", () => ({
  useMutation: (ref: { fn: () => unknown }) => {
    const name = String(ref?.fn?.() ?? "")
    if (name === "startAnalysis") return startAnalysis
    if (name === "beginAnalysis") return beginAnalysis
    if (name === "claim") return claim
    return vi.fn()
  },
}))
vi.mock("@/convex/_generated/api", () => ({
  api: {
    onboarding: {
      beginAnalysis: { fn: () => "beginAnalysis" },
      startAnalysis: { fn: () => "startAnalysis" },
      claim: { fn: () => "claim" },
    },
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s, language: "en" }) }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => mode }))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => getStarted }))
vi.mock("@/app/lib/onboarding/use-grant-holdings", () => ({
  useGrantHoldings: (wallet: string | null) => {
    readWallets.push(wallet)
    return wallet ? holdings : undefined
  },
}))
// The balance refreshes after a grant read the chain; they are not under test here.
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({ refreshBorrowAccountsAfterFunding: vi.fn() }))
vi.mock("@/app/lib/lend-system/use-chain-lend-positions", () => ({ requestLendPositionsRefresh: vi.fn() }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ refreshWalletBalances: vi.fn() }))

const WALLET = "0xabc0000000000000000000000000000000000001"
const grant = vi.fn(
  async (_url?: unknown, _init?: unknown) =>
    new Response(JSON.stringify({ wallet: WALLET, grants: [], failed: [] }), { status: 201 }),
)

/** Holds the faucet's answer until `release` is called, as a real grant takes minutes. */
function holdGrant() {
  let release: () => void = () => undefined
  grant.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        release = () => resolve(new Response(JSON.stringify({ wallet: WALLET, grants: [], failed: [] }), { status: 201 }))
      }),
  )
  return () => release()
}

function stateAt(step: OnboardingGateState["onboardingStep"]): OnboardingGateState {
  return {
    onboardingStep: step,
    profile: null,
    config: { basket: [], tweetTemplate: "", xHandle: "", resourcesLinks: [] },
    economy: { userCount: 1, perUserTargetUsd: 1_000_000 },
  }
}

const row = (id: "gas" | "tokens" | "positions") => screen.getByTestId(`grant-row-${id}`)
const statuses = () => ["gas", "tokens", "positions"].map((id) => row(id as "gas").getAttribute("data-status"))
const enterButton = () => screen.getByRole("button", { name: "Enter the testnet" })
/** The card's one button, whatever it says. */

beforeEach(() => {
  mode = "ethereum-sepolia"
  holdings = undefined
  readWallets.length = 0
  calls.length = 0
  resetTestnetFundingForTests()
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal("fetch", grant)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

/** The words the testnet's onboarding must never show (Josue, 2 Dec 2026). */
const FORBIDDEN = [/claim/i, /allocation/i, /\bseats?\b/i, /share on x/i, /waitlist/i, /\bspot\b/i]

describe("testnet onboarding: one card", () => {
  it("shows the network, the welcome, one line, the three things a wallet gets and one button", () => {
    const { container } = render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    expect(screen.getByTestId("testnet-network-pill")).toHaveTextContent("Ethereum Sepolia")
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Welcome to Sepolia")
    expect(screen.getByText("Every action is a real transaction with free test tokens.")).toBeInTheDocument()
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Test ETH for gas",
      "Test tokens: USDC, USDT, GHO…",
      "LP positions to borrow against",
    ])
    // Before the click the rows only list the grant, and the wallet's balances are not read.
    expect(statuses()).toEqual(["listed", "listed", "listed"])
    expect(readWallets.every((wallet) => wallet === null)).toBe(true)
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Enter the testnet"])
    expect(screen.getByText("Terms & Conditions")).toHaveAttribute("target", "_blank")
    // No name, language, currency, appearance or DEX question.
    expect(container.querySelectorAll("input, select, [role='combobox'], [aria-pressed]")).toHaveLength(0)
  })

  it.each(["ethereum-sepolia", "anvil", null] as const)("labels the button Enter the testnet on %s", (current) => {
    mode = current
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    expect(enterButton()).toBeInTheDocument()
  })

  it("names the network only when the page runs on one", () => {
    mode = "anvil"
    const { unmount } = render(<GuestOnboardingFlow />)
    expect(screen.getByTestId("testnet-network-pill")).toHaveTextContent("Anvil")
    unmount()
    mode = null
    render(<GuestOnboardingFlow />)
    expect(screen.queryByTestId("testnet-network-pill")).toBeNull()
  })

  it("never shows claim, allocation, seats, waitlist or share wording, signed in or not", () => {
    for (const current of ["ethereum-sepolia", "base-sepolia", "anvil"] as const) {
      mode = current
      const signedIn = render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
      const guest = render(<GuestOnboardingFlow />)
      for (const text of [signedIn.container.textContent ?? "", guest.container.textContent ?? ""]) {
        for (const word of FORBIDDEN) expect(text).not.toMatch(word)
      }
      cleanup()
    }
  })
})

describe("testnet onboarding: one click", () => {
  it("finishes a new wallet's setup and asks the faucet for Ethereum Sepolia only", async () => {
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    await waitFor(() => expect(claim).toHaveBeenCalledWith({ wallet: WALLET, useExistingFunds: true, network: "ethereum-sepolia" }))
    expect(calls).toEqual(["beginAnalysis", "startAnalysis", "finishSetup"])
    expect(grant).toHaveBeenCalledWith(
      "/api/faucet/grant",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ chain: "ethereum" }) }),
    )
    await waitFor(() => expect(testnetFundingState()).toEqual({ status: "funded", wallet: WALLET }))
  })

  it("runs the whole setup again on every click, so a step read before a reset never blocks it", async () => {
    render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
    fireEvent.click(enterButton())
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    expect(calls).toEqual(["beginAnalysis", "startAnalysis", "finishSetup"])
  })

  it("puts the failure on the button: Try again, the real reason in its title, and it runs the setup again", async () => {
    claim.mockRejectedValueOnce(new Error("Connection lost while the request was in flight"))
    render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
    fireEvent.click(enterButton())

    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(retry).toHaveAttribute("title", "Connection lost while the request was in flight")
    // No text line on the card: only the button speaks.
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("status")).toBeNull()
    fireEvent.click(retry)
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(2))
    // The first entry failed at its last step; Try again ran every step again.
    expect(calls).toEqual(["beginAnalysis", "startAnalysis", "beginAnalysis", "startAnalysis", "finishSetup"])
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull())
  })

  it("names a coded server reason instead of a bare server error", async () => {
    claim.mockRejectedValueOnce(
      Object.assign(new Error("[CONVEX M(onboarding:claim)] [Request ID: 1] Server Error"), {
        data: { code: "SETUP_INCOMPLETE", message: "SETUP_INCOMPLETE: run the wallet check before entering." },
      }),
    )
    render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
    fireEvent.click(enterButton())
    expect(await screen.findByRole("button", { name: "Try again" })).toHaveAttribute(
      "title",
      "Your wallet's setup did not finish. Retry to run it again.",
    )
  })

  it("asks an expired session to sign in again instead of retrying the same failure", async () => {
    claim.mockRejectedValueOnce(
      Object.assign(new Error("[CONVEX M(onboarding:claim)] Server Error"), {
        data: { code: "UNAUTHENTICATED", message: "UNAUTHENTICATED: connect this wallet and sign in to continue." },
      }),
    )
    render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
    fireEvent.click(enterButton())

    const signIn = await screen.findByRole("button", { name: "Sign in again" })
    expect(signIn).toHaveAttribute("title", "Your session has expired. Reconnect your wallet and sign in to continue.")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    fireEvent.click(signIn)
    expect(getStarted).toHaveBeenCalledTimes(1)
    // Signed in again, the wallet enters without a second click.
    expect(sessionStorage.getItem("avana.enter-testnet-intent")).not.toBeNull()
  })

  it("treats a setup that did not reach done as a failure, without waitlist wording", async () => {
    claim.mockResolvedValueOnce({ status: "waitlisted", allocatedUsd: 0 })
    render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
    fireEvent.click(enterButton())
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(retry).toHaveAttribute("title", "Your wallet's setup did not finish. Retry to run it again.")
    for (const word of FORBIDDEN) expect(retry.getAttribute("title")).not.toMatch(word)
  })

  it("enters at once after sign-in when the click was made before it, once", async () => {
    markEnterTestnetIntent()
    const first = render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    first.unmount()

    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    await act(async () => undefined)
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it("does not enter by itself on a plain visit", async () => {
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    await act(async () => undefined)
    expect(claim).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
  })

  it("resumes a click that a reload interrupted", async () => {
    render(<OnboardingFlow wallet={WALLET} state={stateAt("analyzing")} />)
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    expect(calls).toEqual(["beginAnalysis", "startAnalysis", "finishSetup"])
  })
})

describe("testnet onboarding: the funds arriving, then the done screen", () => {
  it("checks each row from the wallet's balances, a spinner first, then the done screen once every row is in", async () => {
    const releaseGrant = holdGrant()
    const view = render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    const again = () => view.rerender(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await act(async () => undefined)
    // The grant is still being sent: the wallet is not marked done before the faucet answers.
    expect(claim).not.toHaveBeenCalled()

    // The click reads the wallet; the gas row waits first, the others after it, and the button waits too.
    expect(readWallets).toContain(WALLET)
    expect(statuses()).toEqual(["waiting", "pending", "pending"])
    // The intro gives way to the funding screen: no button, the rail sweeping while the funds arrive.
    expect(screen.getByRole("status")).toHaveTextContent("Sending your test funds…")
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByTestId("onboarding-rail")).toHaveAttribute("data-running", "true")

    holdings = { gas: true, tokens: false, positions: false }
    again()
    expect(statuses()).toEqual(["done", "waiting", "pending"])

    holdings = { gas: true, tokens: true, positions: false }
    again()
    expect(statuses()).toEqual(["done", "done", "waiting"])
    expect(screen.queryByRole("link", { name: "Enter the platform" })).toBeNull()

    holdings = { gas: true, tokens: true, positions: true }
    again()
    expect(statuses()).toEqual(["done", "done", "done"])
    expect(screen.getByRole("status")).toHaveTextContent("Almost there…")
    // Every row is in, but the setup waits for the faucet's answer.
    expect(screen.queryByRole("link", { name: "Enter the platform" })).toBeNull()
    await act(async () => releaseGrant())
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    // The done screen: no navigation, its button opens the app.
    expect(await screen.findByRole("link", { name: "Enter the platform" })).toHaveAttribute("href", "/")
    expect(screen.queryByRole("button", { name: "Enter the testnet" })).toBeNull()

    await act(async () => releaseGrant())
  })

  it("offers the done screen once the faucet answered, even with a row it could not fill", async () => {
    holdings = { gas: true, tokens: true, positions: false }
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    expect(await screen.findByRole("link", { name: "Enter the platform" })).toHaveAttribute("href", "/")
  })

  it("waits for the setup before the done screen, even with every row in", async () => {
    let finish: (value: { status: string; allocatedUsd: number }) => void = () => undefined
    claim.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    holdings = { gas: true, tokens: true, positions: true }
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(statuses()).toEqual(["done", "done", "done"])
    expect(screen.queryByRole("link", { name: "Enter the platform" })).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("Almost there…")
    await act(async () => finish({ status: "done", allocatedUsd: 0 }))
    expect(screen.getByRole("link", { name: "Enter the platform" })).toBeInTheDocument()
  })

  it("says on the button when the funds could not be sent, and its click asks the faucet again", async () => {
    grant.mockResolvedValueOnce(
      new Response(JSON.stringify({ wallet: WALLET, grants: [], failed: ["ethereum"] }), { status: 500 }),
    )
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(retry).toHaveAttribute("title", "Test funds could not be sent.")
    // A failure brings the intro back, each row saying whether it arrived: none did.
    expect(statuses()).toEqual(["pending", "pending", "pending"])
    expect(screen.queryByRole("link", { name: "Enter the platform" })).toBeNull()
    // An unfunded wallet is never marked done.
    expect(claim).not.toHaveBeenCalled()
    fireEvent.click(retry)
    await waitFor(() => expect(grant).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole("link", { name: "Enter the platform" })).toBeInTheDocument()
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it("on a network without a faucet, the button says so, and the wallet is not marked done", async () => {
    holdings = { gas: true, tokens: false, positions: false }
    grant.mockResolvedValueOnce(new Response(JSON.stringify({ error: "no faucet on this network" }), { status: 404 }))
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    expect(await screen.findByRole("button", { name: "No faucet here" })).toBeDisabled()
    expect(screen.queryByText("This network has no faucet yet.")).toBeNull()
    expect(screen.queryByRole("link", { name: "Enter the platform" })).toBeNull()
    expect(claim).not.toHaveBeenCalled()
    expect(statuses()).toEqual(["listed", "listed", "listed"])
  })
})

describe("testnet onboarding before sign-in", () => {
  it("opens the wallet's connect and sign-in and remembers the click", () => {
    render(<GuestOnboardingFlow />)
    fireEvent.click(enterButton())
    expect(getStarted).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem("avana.enter-testnet-intent")).not.toBeNull()
    expect(grant).not.toHaveBeenCalled()
    // A guest's rows only list the grant.
    expect(statuses()).toEqual(["listed", "listed", "listed"])
  })
})
