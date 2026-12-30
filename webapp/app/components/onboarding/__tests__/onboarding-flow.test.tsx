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
import {
  ENTER_APP_AFTER_MS,
  FINISHING_MAX_MS,
  OnboardingFlow,
  SAVED_ANSWERS_WAIT_MS,
  SETUP_SCREEN_MAX_MS,
  type OnboardingGateState,
} from "../onboarding-flow"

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
/** The questions are done and the funds are still on their way: the logo turns. */
const finishing = () => screen.findByTestId("onboarding-finishing")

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

/** The words the testnet's onboarding must never show. */
const FORBIDDEN = [/claim/i, /allocation/i, /\bseats?\b/i, /share on x/i, /waitlist/i, /\bspot\b/i]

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
})

describe("testnet onboarding: the funds arriving, then the done screen", () => {
  it("checks each row from the wallet's balances, moves on once the gas and tokens land, and welcomes once the faucet answered", async () => {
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

    // Gas and tokens in: the wallet is set up and, having answered before, waits at the end while the LPs arrive.
    holdings = { gas: true, tokens: true, positions: false }
    again()
    expect(await finishing()).toBeInTheDocument()
    expect(title()).toHaveTextContent("Almost there…")
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId("onboarding-opening")).toBeNull()

    await act(async () => releaseGrant())
    // The last screen, which has not opened the app yet.
    expect(await opening()).toHaveTextContent("Welcome to Sepolia")
    expect(push).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Enter the testnet" })).toBeNull()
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
    expect(await finishing()).toBeInTheDocument()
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
      await act(async () => vi.advanceTimersByTimeAsync(SETUP_SCREEN_MAX_MS - 1_000))
      expect(title()).toHaveTextContent("Setting up your wallet")
      // The funding screen never holds the user: past it, the end waits with no failure while the faucet is asked again.
      await act(async () => vi.advanceTimersByTimeAsync(30_000))
      expect(screen.queryByRole("button")).toBeNull()
      expect(screen.getByTestId("onboarding-finishing")).toBeInTheDocument()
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

describe("testnet onboarding when some LPs do not arrive", () => {
  const V4 = "USDC / DAI · Uniswap v4 LP"
  const V2 = "USDC / DAI · Uniswap v2 LP"
  const received = [{ step: "gas", detail: "topped up" }, { step: "token USDC", detail: "sent" }]
  const missing = { step: V2, detail: "The pool refused it", failed: true }
  const record = (steps: object[]) => new Response(JSON.stringify({ steps }), { status: 200 })

  // Never a page about missing LPs. They are asked for again in the background.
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

  it("moves on as soon as the faucet's lines say gas and tokens landed, before the wallet read, and welcomes once the stream ends", async () => {
    let send: (message: object) => void = () => undefined
    let end: () => void = () => undefined
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        send = (message) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(message)}\n`))
        end = () => controller.close()
      },
    })
    const push = (event: object) => send({ type: "progress", ...event })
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
    expect(await finishing()).toBeInTheDocument()
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
    // The end lists nothing to wait for: only the logo turns.
    expect(screen.queryByTestId("grant-live-line")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    await act(async () => {
      push({ line: V4, phase: "confirmed", txHash: "0xab" })
      send({ type: "result", status: 200, body: { steps: [{ step: "gas" }, { step: "token USDC" }, { step: V4 }] } })
      end()
    })
    expect(await opening()).toBeInTheDocument()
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
      expect(screen.getByText("Test funds could not be sent.")).toBeInTheDocument()
      expect(screen.queryByText("Some of your test funds did not arrive.")).toBeNull()
      expect(screen.getByText("Faucet is out of stock")).toBeInTheDocument()
      expect(claim).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      grant.mockReset()
      grant.mockImplementation(async () => new Response(JSON.stringify({ wallet: WALLET, grants: [], failed: [] }), { status: 201 }))
    }
  })
})

// The two questions fill the wait for the funds; nothing on them waits for the faucet.
describe("testnet onboarding: the questions while the funds arrive", () => {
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

  it("saves the name on Continue, asks the DEXs, saves them, then waits at the end until the faucet answered", async () => {
    const releaseGrant = await untilTheLpWait()
    fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ada" } })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByTestId("onboarding-dex-sources")
    expect(title()).toHaveTextContent("Which DEXs do you use the most?")
    expect(savePreferences).toHaveBeenCalledWith({ preferences: { name: "Ada", language: "EN", currency: "USD", theme: "light" } })
    // The name is saved now, which must not count as "answered before" and skip the second question.
    profile = { preferences: { name: "Ada" } }
    // The rail stands still on the questions: nothing rolls on Continue.
    expect(rail()).not.toHaveAttribute("data-running")

    fireEvent.click(screen.getByRole("button", { name: "Uniswap" }))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    expect(await finishing()).toBeInTheDocument()
    expect(savePreferences).toHaveBeenLastCalledWith({ preferences: { dexSources: ["uniswap"] } })
    expect(card()).toHaveAttribute("data-state", "finishing")
    await act(async () => releaseGrant())
    expect(await opening()).toBeInTheDocument()
    expect(card()).toHaveAttribute("data-state", "complete")
  })

  it("plays no wave on Continue: the rail's light stays off through both questions", async () => {
    const releaseGrant = await untilTheLpWait()
    const lit = () => rail().hasAttribute("data-running") || rail().querySelector("span") !== null
    expect(lit()).toBe(false)
    fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ada" } })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByTestId("onboarding-dex-sources")
    expect(lit()).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Uniswap" }))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    expect(await finishing()).toBeInTheDocument()
    expect(screen.queryByTestId("onboarding-rail")).toBeNull()
    await act(async () => releaseGrant())
  })

  describe("when the read of the saved answers is slow", () => {
    afterEach(() => vi.useRealTimers())

    /** The wait is over and the read has not answered. */
    async function pastTheWait() {
      profile = undefined
      holdings = { gas: true, tokens: true, positions: false }
      const releaseGrant = holdGrant()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const view = render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
      fireEvent.click(enterButton())
      // The setup finishes first; the wait starts then.
      await act(async () => vi.advanceTimersByTimeAsync(200))
      expect(screen.queryByTestId("onboarding-personalize")).toBeNull()
      await act(async () => vi.advanceTimersByTimeAsync(SAVED_ANSWERS_WAIT_MS))
      const read = async (saved: typeof profile) => {
        profile = saved
        view.rerender(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
        await act(async () => vi.advanceTimersByTimeAsync(50))
      }
      return { read, releaseGrant }
    }

    it("asks the questions, and never opens the app as if they were answered", async () => {
      const { read, releaseGrant } = await pastTheWait()
      expect(screen.getByTestId("onboarding-personalize")).toBeInTheDocument()
      await act(async () => vi.advanceTimersByTimeAsync(ENTER_APP_AFTER_MS * 2))
      await read(null)
      expect(screen.getByTestId("onboarding-personalize")).toBeInTheDocument()
      expect(push).not.toHaveBeenCalled()
      await act(async () => releaseGrant())
    })

    it("ends the questions when the read then says the wallet answered before", async () => {
      const { read, releaseGrant } = await pastTheWait()
      await read(ANSWERED_BEFORE)
      expect(screen.getByTestId("onboarding-finishing")).toBeInTheDocument()
      await act(async () => releaseGrant())
    })

    it("keeps the questions once the user started to answer", async () => {
      const { read, releaseGrant } = await pastTheWait()
      fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ad" } })
      await read(ANSWERED_BEFORE)
      expect(screen.getByLabelText("What should we call you?")).toHaveValue("Ad")
      await act(async () => releaseGrant())
    })
  })
})

// The done screen opens the app by itself, with or without the last LPs.
describe("testnet onboarding: the done screen opens the app", () => {
  afterEach(() => vi.useRealTimers())

  it("moves on to the questions within the funding screen's limit, and opens the app only once the funds are in", async () => {
    profile = null
    const releaseGrant = holdGrant()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await act(async () => vi.advanceTimersByTimeAsync(SETUP_SCREEN_MAX_MS - 500))
    expect(screen.getByTestId("testnet-welcome")).toHaveAttribute("data-state", "entering")
    expect(screen.queryByTestId("onboarding-personalize")).toBeNull()
    await act(async () => vi.advanceTimersByTimeAsync(600))
    expect(screen.getByTestId("onboarding-personalize")).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("What should we call you?"), { target: { value: "Ada" } })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await act(async () => vi.advanceTimersByTimeAsync(50))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await act(async () => vi.advanceTimersByTimeAsync(50))
    expect(screen.getByTestId("onboarding-finishing")).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTimeAsync(ENTER_APP_AFTER_MS * 2))
    expect(push).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()

    await act(async () => releaseGrant())
    await act(async () => vi.advanceTimersByTimeAsync(50))
    expect(screen.getByTestId("onboarding-opening")).toHaveTextContent("Welcome to Sepolia")
    await act(async () => vi.advanceTimersByTimeAsync(ENTER_APP_AFTER_MS))
    expect(push).toHaveBeenCalledWith("/portfolio")
  })

  it("stops turning after a minute when the faucet never answers, and Try again runs the setup again", async () => {
    profile = ANSWERED_BEFORE
    const releaseGrant = holdGrant()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<OnboardingFlow wallet={WALLET} state={stateAt("wallet")} />)
    fireEvent.click(enterButton())
    await act(async () => vi.advanceTimersByTimeAsync(SETUP_SCREEN_MAX_MS + 100))
    expect(screen.getByTestId("onboarding-finishing")).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTimeAsync(FINISHING_MAX_MS - 1_000))
    expect(screen.getByTestId("onboarding-finishing")).toBeInTheDocument()

    await act(async () => vi.advanceTimersByTimeAsync(1_500))
    expect(title()).toHaveTextContent("Not finished yet")
    expect(beginAnalysis).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await act(async () => vi.advanceTimersByTimeAsync(50))
    // The faucet's open request is joined, not sent twice.
    expect(beginAnalysis).toHaveBeenCalledTimes(2)
    expect(grant).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("onboarding-finishing")).toBeInTheDocument()
    await act(async () => releaseGrant())
    await act(async () => vi.advanceTimersByTimeAsync(50))
    expect(screen.getByTestId("onboarding-opening")).toBeInTheDocument()
  })
})
