import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import type { GrantHoldings } from "@/app/lib/onboarding/grant-progress"
import { rememberLpGreeting } from "@/app/lib/onboarding/last-lp-line"
import {
  markEnterTestnetIntent,
  resetTestnetFundingForTests,
  testnetFundingState,
  RETRY_WAITS_MS,
} from "@/app/lib/onboarding/testnet-funding"
import { ENTER_APP_AFTER_MS, OnboardingFlow, SAVED_ANSWERS_WAIT_MS, type OnboardingGateState } from "../onboarding-flow"
import { LOGO_UNFOLDS_ONCE } from "@/app/components/motion/logo-unfolds"
import { ONBOARDING_CARD_BOX_CLASS } from "../testnet-welcome"
import { TestnetFundingToast } from "../testnet-funding-toast"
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
// The wallet's saved preferences (wallet/profiles.getMine): a name or a DEX means it answered the questions before.
// Undefined while the read is on its way; null for a wallet with no profile.
const ANSWERED_BEFORE = { preferences: { name: "Ada" } }
let profile: { preferences?: { name?: string; dexSources?: string[] } } | null | undefined = ANSWERED_BEFORE
const profileReads: unknown[] = []
const savePreferences = vi.fn(async (_args: { preferences: Record<string, unknown> }) => ({ status: "updated" }))

// The tab's personal reads (tab-state.ts) through the mocked reads below.
vi.mock("@/app/lib/convex/tab-state", async () => ({ useTabRead: (await import("convex/react")).useQuery, tabPartOf: () => null }))
vi.mock("convex/react", () => ({
  useMutation: (ref: { fn: () => unknown }) => {
    const name = String(ref?.fn?.() ?? "")
    if (name === "startAnalysis") return startAnalysis
    if (name === "beginAnalysis") return beginAnalysis
    if (name === "claim") return claim
    if (name === "savePreferences") return savePreferences
    return vi.fn()
  },
  useQuery: (_ref: unknown, args: unknown) => {
    profileReads.push(args)
    return args === "skip" ? undefined : profile
  },
}))
vi.mock("@/convex/_generated/api", () => ({
  api: {
    onboarding: {
      beginAnalysis: { fn: () => "beginAnalysis" },
      startAnalysis: { fn: () => "startAnalysis" },
      claim: { fn: () => "claim" },
    },
    wallet: { profiles: { getMine: { fn: () => "getMine" }, savePreferences: { fn: () => "savePreferences" } } },
  },
}))
vi.mock("@/app/components/theme-provider", () => ({ useThemeOptional: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", () => ({
  LANGUAGE_OPTIONS: [{ code: "EN", label: "English" }],
  CURRENCY_OPTIONS: [{ code: "USD", label: "USD" }],
  useOptionalLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))
vi.mock("@/app/components/currency-flag", () => ({ CurrencyFlag: () => null }))
const push = vi.fn()
let pathname = "/onboarding"
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, prefetch: vi.fn() }), usePathname: () => pathname }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))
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
const title = () => screen.getByRole("heading", { level: 1 })
const enterButton = () => screen.getByRole("button", { name: "Enter the testnet" })
/** The last screen: the logo unfolding, with nothing to press. */
const opening = () => screen.findByTestId("onboarding-opening")

beforeEach(() => {
  mode = "ethereum-sepolia"
  holdings = undefined
  profile = ANSWERED_BEFORE
  profileReads.length = 0
  pathname = "/onboarding"
  rememberLpGreeting(null)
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
    // Josue, 24 Dec 2026: the title names the network, with no tag over it.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Try Avana on Ethereum Sepolia")
    expect(screen.queryByTestId("testnet-network-pill")).toBeNull()
    expect(screen.getByRole("heading", { level: 1 }).className).toContain("md:text-[22px]")
    expect(screen.getByText("Test the whole platform with risk-free test tokens, as many transactions as you like. If you have any feedback, let us know.")).toBeInTheDocument()
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Test ETH for gas",
      "Test tokens",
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

  it("names the network the page runs on in its title, Ethereum Sepolia by default", () => {
    mode = "anvil"
    const { unmount } = render(<GuestOnboardingFlow />)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Try Avana on Anvil")
    unmount()
    mode = null
    render(<GuestOnboardingFlow />)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Try Avana on Ethereum Sepolia")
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

  it("says why it stopped, and Try again runs the setup again", async () => {
    claim.mockRejectedValueOnce(new Error("Connection lost while the request was in flight"))
    render(<OnboardingFlow wallet={WALLET} state={stateAt("eligible")} />)
    fireEvent.click(enterButton())

    const retry = await screen.findByRole("button", { name: "Try again" })
    // The reason is on the card, where a phone shows it too (S7-03), not in the button's title.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Not finished yet")
    expect(screen.getByText("Connection lost while the request was in flight")).toBeInTheDocument()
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
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument()
    expect(screen.getByText("Your wallet's setup did not finish. Retry to run it again.")).toBeInTheDocument()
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
    expect(screen.getByText("Your session has expired. Reconnect your wallet and sign in to continue.")).toBeInTheDocument()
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
    await screen.findByRole("button", { name: "Try again" })
    const line = screen.getByText("Your wallet's setup did not finish. Retry to run it again.")
    for (const word of FORBIDDEN) expect(line.textContent).not.toMatch(word)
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
    expect(title()).toHaveTextContent("Setting up your wallet")
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByTestId("onboarding-rail")).toHaveAttribute("data-running", "true")

    holdings = { gas: true, tokens: false, positions: false }
    again()
    expect(statuses()).toEqual(["done", "waiting", "pending"])

    holdings = { gas: true, tokens: true, positions: false }
    again()
    expect(statuses()).toEqual(["done", "done", "waiting"])
    expect(screen.queryByTestId("onboarding-opening")).toBeNull()

    holdings = { gas: true, tokens: true, positions: true }
    again()
    expect(statuses()).toEqual(["done", "done", "done"])
    expect(title()).toHaveTextContent("Almost there…")
    // Every row is in, but the setup waits for the faucet's answer.
    expect(screen.queryByTestId("onboarding-opening")).toBeNull()
    await act(async () => releaseGrant())
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    // The last screen, which has not opened the app yet.
    expect(await opening()).toBeInTheDocument()
    expect(push).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Enter the testnet" })).toBeNull()

    await act(async () => releaseGrant())
  })

  it("offers the done screen once the faucet answered, even with a row it could not fill", async () => {
    holdings = { gas: true, tokens: true, positions: false }
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    expect(await opening()).toBeInTheDocument()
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
    expect(screen.queryByTestId("onboarding-opening")).toBeNull()
    expect(title()).toHaveTextContent("Almost there…")
    await act(async () => finish({ status: "done", allocatedUsd: 0 }))
    expect(screen.getByTestId("onboarding-opening")).toBeInTheDocument()
  })

  const refused = () => new Response(JSON.stringify({ wallet: WALLET, grants: [], failed: ["ethereum"] }), { status: 500 })

  it("asks a faucet that failed again by itself, and shows no failure meanwhile", async () => {
    grant.mockResolvedValueOnce(refused())
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    expect(await opening()).toBeInTheDocument()
    expect(grant).toHaveBeenCalledTimes(2)
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it("says when the funds could not be sent only once its own tries are used up, and its button asks again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      for (let ask = 0; ask <= RETRY_WAITS_MS.length; ask++) grant.mockResolvedValueOnce(refused())
      render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
      fireEvent.click(enterButton())
      await act(async () => vi.advanceTimersByTimeAsync(30_000))
      expect(screen.queryByRole("button")).toBeNull()
      expect(title()).toHaveTextContent("Setting up your wallet")
      await act(async () => vi.advanceTimersByTimeAsync(RETRY_WAITS_MS.reduce((sum, wait) => sum + wait, 0)))
      const retry = screen.getByRole("button", { name: "Try again" })
      expect(screen.getByText("Test funds could not be sent.")).toBeInTheDocument()
      // Each row says whether it arrived: none did.
      expect(statuses()).toEqual(["pending", "pending", "pending"])
      // An unfunded wallet is never marked done.
      expect(claim).not.toHaveBeenCalled()
      fireEvent.click(retry)
      expect(await opening()).toBeInTheDocument()
      expect(claim).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("on a network without a faucet, the button says so, and the wallet is not marked done", async () => {
    holdings = { gas: true, tokens: false, positions: false }
    grant.mockResolvedValueOnce(new Response(JSON.stringify({ error: "no faucet on this network" }), { status: 404 }))
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())

    expect(await screen.findByRole("button", { name: "No faucet here" })).toBeDisabled()
    expect(screen.queryByText("This network has no faucet yet.")).toBeNull()
    expect(screen.queryByTestId("onboarding-opening")).toBeNull()
    expect(claim).not.toHaveBeenCalled()
    expect(statuses()).toEqual(["listed", "listed", "listed"])
  })
})

describe("testnet onboarding when some LPs do not arrive (S7-03)", () => {
  const V4 = "USDC / DAI · Uniswap v4 LP"
  const V2 = "USDC / DAI · Uniswap v2 LP"
  const received = [{ step: "gas", detail: "topped up" }, { step: "token USDC", detail: "sent" }]
  const missing = { step: V2, detail: "The pool refused it", failed: true }
  const record = (steps: object[]) => new Response(JSON.stringify({ steps }), { status: 200 })

  // Josue, 24 Dec 2026: never a page about missing LPs. They are asked for again in the background.
  it.each([
    ["an LP", [...received, { step: V4, detail: "minted" }, missing]],
    ["a token", [...received, { step: "token GHO", detail: "Network is busy", failed: true }, { step: V4, detail: "minted" }]],
  ])("lets the wallet in when %s failed, says nothing of it, and asks for it again in the background", async (_what, steps) => {
    grant.mockResolvedValueOnce(record(steps))
    let release: (r: Response) => void = () => undefined
    grant.mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve)))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
      fireEvent.click(enterButton())
      expect(await opening()).not.toHaveTextContent(/LP|did not/)
      expect(screen.queryByRole("button")).toBeNull()
      await waitFor(() => expect(grant).toHaveBeenCalledTimes(2))
      await act(async () => {
        vi.advanceTimersByTime(ENTER_APP_AFTER_MS)
      })
      expect(push).toHaveBeenCalledWith("/portfolio")
      expect(testnetFundingState()).toMatchObject({ status: "funding", partial: true })
      await act(async () => release(record([...received, { step: V4, detail: "minted" }, { step: V2, detail: "minted" }])))
      await waitFor(() => expect(testnetFundingState().status).toBe("funded"))
      expect(claim).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("lets the wallet in as soon as the faucet's lines say gas and tokens landed, before the wallet read", async () => {
    let push: (event: object) => void = () => undefined
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (event) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ type: "progress", ...event })}\n`))
      },
    })
    grant.mockResolvedValueOnce(new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } }))
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await act(async () => {
      for (const line of ["gas", "token USDC", V4]) push({ line, phase: "queued" })
      push({ line: "gas", phase: "confirmed" })
      push({ line: V4, phase: "sent", txHash: "0xab" })
    })
    expect(claim).not.toHaveBeenCalled()
    // The title names what is on its way now.
    expect(title()).toHaveTextContent("Sending USDC / DAI LP…")
    await act(async () => push({ line: "token USDC", phase: "confirmed" }))
    expect(await opening()).toBeInTheDocument()
    // The LP still on its way lands behind the app: the last screen lists nothing to wait for.
    expect(screen.queryByTestId("grant-live-line")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("keeps a wallet no token reached on the funding screen while the faucet is asked again, then says why", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      grant.mockImplementation(async () =>
        record([{ step: "gas", detail: "topped up" }, { step: "token USDC", detail: "Faucet is out of stock", failed: true }]),
      )
      render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
      fireEvent.click(enterButton())
      await act(async () => vi.advanceTimersByTimeAsync(5_000))
      expect(screen.getByTestId("testnet-welcome")).toHaveAttribute("data-state", "entering")
      expect(title()).toHaveTextContent("Sending USDC…")
      await act(async () => vi.advanceTimersByTimeAsync(RETRY_WAITS_MS.reduce((sum, wait) => sum + wait, 0)))
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
      expect(screen.getByText("Some of your test funds did not arrive.")).toBeInTheDocument()
      expect(screen.getByText("Faucet is out of stock")).toBeInTheDocument()
      expect(claim).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      grant.mockReset()
      grant.mockImplementation(async () => new Response(JSON.stringify({ wallet: WALLET, grants: [], failed: [] }), { status: 201 }))
    }
  })
})

// Josue, 21 Dec 2026: the first onboarding's two questions fill the wait for the LP positions.
describe("testnet onboarding: the questions while the LPs arrive", () => {
  const rail = () => screen.getByTestId("onboarding-rail")
  const card = () => screen.getByTestId("testnet-welcome")

  /** A new wallet whose gas and tokens are in while the faucet still sends its LPs. */
  async function untilTheLpWait() {
    profile = null
    holdings = { gas: true, tokens: true, positions: false }
    const releaseGrant = holdGrant()
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await screen.findByTestId("onboarding-personalize")
    return releaseGrant
  }

  it("asks nothing before the click, and reads the saved answers only from it on", () => {
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    expect(profileReads.every((args) => args === "skip")).toBe(true)
    fireEvent.click(enterButton())
    expect(profileReads.at(-1)).toEqual({})
  })

  it("asks the name in the title, with the rail still moving and nothing said of the funds", async () => {
    const releaseGrant = await untilTheLpWait()
    expect(card()).toHaveAttribute("data-state", "questions")
    expect(claim).toHaveBeenCalledTimes(1)
    expect(rail()).toHaveAttribute("data-running", "true")
    expect(card().firstElementChild).toBe(rail())
    expect(title()).toHaveTextContent("Let's make Avana yours")
    expect(card()).not.toHaveTextContent(/Sending|Setting up|Verifying|connected|Processing/)
    // The grant's rows and the done screen are not shown meanwhile.
    expect(screen.queryByTestId("grant-card")).toBeNull()
    expect(screen.queryByTestId("onboarding-opening")).toBeNull()
    await act(async () => releaseGrant())
  })

  // S7-04 (Josue, 21 Dec 2026): the block sits high on every step. The test page has no layout, so the proof is that
  // everything above the card (the rail, the pills, the title, its line, the moving line) is the same elements with the
  // same classes on the three steps, and the card is the same box in the same place among them.
  it("keeps the card at the same top position from the funding step through the name and DEX questions", async () => {
    /** Every element drawn before `box` in the onboarding card, as tag and classes, in order. */
    const above = (box: HTMLElement) => {
      const shape = (element: Element): string =>
        `${element.tagName}.${element.getAttribute("class") ?? ""}[${[...element.children].map(shape).join(",")}]`
      const levels: string[] = []
      for (let at: Element = box; at !== card(); at = at.parentElement!) {
        const before: string[] = []
        for (let prev = at.previousElementSibling; prev; prev = prev.previousElementSibling) before.unshift(shape(prev))
        levels.unshift(`${at.parentElement!.tagName}.${at.parentElement!.getAttribute("class") ?? ""}>${before.join("+")}`)
      }
      return levels
    }
    const box = (element: HTMLElement) => ONBOARDING_CARD_BOX_CLASS.split(" ").filter((part) => element.className.split(" ").includes(part))

    profile = null
    holdings = { gas: true, tokens: false, positions: false }
    const releaseGrant = holdGrant()
    const view = render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    const funding = await screen.findByTestId("grant-card")
    const fundingAbove = above(funding)
    const fundingCard = card().className
    // The rail, then the title: nothing else above the card.
    expect(fundingAbove).toHaveLength(2)
    expect(fundingAbove[1]!.split("+")).toHaveLength(1)

    holdings = { gas: true, tokens: true, positions: false }
    view.rerender(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    const name = await screen.findByTestId("onboarding-personalize")
    expect(above(name)).toEqual(fundingAbove)
    expect(box(name)).toEqual(box(funding))
    expect(card().className).toBe(fundingCard)

    fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ada" } })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    const dex = await screen.findByTestId("onboarding-dex-sources")
    expect(above(dex)).toEqual(fundingAbove)
    expect(box(dex)).toEqual(ONBOARDING_CARD_BOX_CLASS.split(" "))
    expect(card().className).toBe(fundingCard)
    await act(async () => releaseGrant())
  })

  it("holds every part's place once the faucet has sent everything, so the card does not move under the reader", async () => {
    const releaseGrant = await untilTheLpWait()
    const name = screen.getByTestId("onboarding-personalize")
    const places = () => [...name.parentElement!.children].map((element) => element.tagName)
    const before = places()
    const railClass = rail().className
    await act(async () => releaseGrant())
    await waitFor(() => expect(rail()).not.toHaveAttribute("data-running"))
    // The same rows in the same order: the title, the card, the buttons.
    expect(places()).toEqual(before)
    expect(rail().className).toBe(railClass)
    expect(title()).toHaveTextContent("Let's make Avana yours")
  })

  it("saves the name on Continue, asks the DEXs, saves them, then shows the done screen", async () => {
    const releaseGrant = await untilTheLpWait()
    fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ada" } })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByTestId("onboarding-dex-sources")
    expect(title()).toHaveTextContent("Which DEXs do you use the most?")
    expect(savePreferences).toHaveBeenCalledWith({ preferences: { name: "Ada", language: "EN", currency: "USD", theme: "light" } })
    // The name is saved now, which must not count as "answered before" and skip the second question.
    profile = { preferences: { name: "Ada" } }
    expect(rail()).toHaveAttribute("data-running", "true")

    fireEvent.click(screen.getByRole("button", { name: "Uniswap" }))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    expect(await opening()).toBeInTheDocument()
    expect(savePreferences).toHaveBeenLastCalledWith({ preferences: { dexSources: ["uniswap"] } })
    expect(card()).toHaveAttribute("data-state", "complete")
    await act(async () => releaseGrant())
  })

  it("goes back to the name question with the name kept", async () => {
    const releaseGrant = await untilTheLpWait()
    fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ada" } })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByTestId("onboarding-dex-sources")
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("What should we call you?")).toHaveValue("Ada")
    await act(async () => releaseGrant())
  })

  it("stills the rail at full once the faucet has sent everything, and keeps the question", async () => {
    const releaseGrant = await untilTheLpWait()
    await act(async () => releaseGrant())
    await waitFor(() => expect(rail()).not.toHaveAttribute("data-running"))
    expect(rail().firstElementChild).toHaveStyle({ width: "100%" })
    expect(screen.getByTestId("onboarding-personalize")).toBeInTheDocument()
  })

  it.each([
    ["a saved name", { preferences: { name: "Ada" } }],
    ["a saved DEX", { preferences: { dexSources: ["curve"] } }],
  ])("skips both questions for a returning wallet with %s", async (_what, saved) => {
    profile = saved
    holdings = { gas: true, tokens: true, positions: false }
    const releaseGrant = holdGrant()
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    expect(await opening()).toBeInTheDocument()
    expect(screen.queryByTestId("onboarding-personalize")).toBeNull()
    expect(savePreferences).not.toHaveBeenCalled()
    await act(async () => releaseGrant())
  })

  it("keeps the funding screen while the saved answers load, and skips the questions if they never do", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      profile = undefined
      holdings = { gas: true, tokens: true, positions: false }
      const releaseGrant = holdGrant()
      render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
      fireEvent.click(enterButton())
      await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
      await act(async () => undefined)
      expect(card()).toHaveAttribute("data-state", "entering")
      await act(async () => {
        vi.advanceTimersByTime(SAVED_ANSWERS_WAIT_MS)
      })
      expect(card()).toHaveAttribute("data-state", "complete")
      await act(async () => releaseGrant())
    } finally {
      vi.useRealTimers()
    }
  })
})

// Josue, 21 Dec 2026: the done screen opens the app by itself, with or without the last LPs.
describe("testnet onboarding: the done screen opens the app", () => {
  const line = () => screen.getByRole("heading", { level: 1 }).nextElementSibling

  /** Clicks through to the done screen with the given saved answers, the faucet still sending unless `landed`. */
  async function untilDone(saved: typeof profile, landed = false) {
    profile = saved
    holdings = { gas: true, tokens: true, positions: landed }
    const releaseGrant = landed ? () => undefined : holdGrant()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await opening()
    return releaseGrant
  }

  afterEach(() => vi.useRealTimers())

  it("with every fund in: the logo unfolds, then the app opens", async () => {
    await untilDone(ANSWERED_BEFORE, true)
    expect(screen.getByTestId("onboarding-opening").querySelector("img")).toHaveAttribute("src", LOGO_UNFOLDS_ONCE)
    expect(line()).toHaveTextContent("One more second…")
    // Nothing to press: it opens by itself.
    expect(screen.getByTestId("onboarding-opening").querySelector("a, button")).toBeNull()
    expect(push).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(ENTER_APP_AFTER_MS)
    })
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith("/portfolio")
  })

  // Josue, 24 Dec 2026: the last screen never says the LPs are what it waits for.
  it("with LPs still coming: says one more second, lists none of them, and opens the app without waiting", async () => {
    const releaseGrant = await untilDone({ preferences: { name: "Ada", dexSources: ["curve", "uniswap"] } })
    expect(line()).toHaveTextContent("One more second…")
    expect(screen.queryByTestId("grant-card")).toBeNull()
    expect(screen.getByTestId("onboarding-opening")).not.toHaveTextContent(/LP|position/)
    await act(async () => {
      vi.advanceTimersByTime(ENTER_APP_AFTER_MS)
    })
    expect(push).toHaveBeenCalledWith("/portfolio")
    expect(testnetFundingState().status).toBe("funding")
    await act(async () => releaseGrant())
  })

  it("greets by name and DEX on the funding toast in the app, then the landed note", async () => {
    const releaseGrant = await untilDone({ preferences: { name: "Ada", dexSources: ["uniswap"] } })
    await act(async () => {
      vi.advanceTimersByTime(ENTER_APP_AFTER_MS)
    })
    cleanup()
    pathname = "/"
    render(<TestnetFundingToast />)
    expect(screen.getByTestId("testnet-funding-toast")).toHaveTextContent("Spoken like an LP, Ada. Your last Uniswap position is on its way.")
    await act(async () => releaseGrant())
    await waitFor(() => expect(screen.getByTestId("testnet-funding-toast")).toHaveTextContent("Your test funds are in your wallet."))
  })

  it("never asks questions or opens the app while the wallet waits for its gas and tokens", async () => {
    profile = null
    const releaseGrant = holdGrant()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await act(async () => {
      vi.advanceTimersByTime(SAVED_ANSWERS_WAIT_MS + ENTER_APP_AFTER_MS)
    })
    expect(screen.getByTestId("testnet-welcome")).toHaveAttribute("data-state", "entering")
    expect(push).not.toHaveBeenCalled()
    await act(async () => releaseGrant())
  })
})

describe("testnet onboarding before sign-in", () => {
  it("opens the wallet's connect and sign-in and remembers the click", () => {
    render(<GuestOnboardingFlow />)
    // A guest's click connects first: it reads as every other connect button (QA, 22 Dec).
    fireEvent.click(screen.getByRole("button", { name: "Get Started" }))
    expect(getStarted).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem("avana.enter-testnet-intent")).not.toBeNull()
    expect(grant).not.toHaveBeenCalled()
    // A guest's rows only list the grant.
    expect(statuses()).toEqual(["listed", "listed", "listed"])
  })
})
