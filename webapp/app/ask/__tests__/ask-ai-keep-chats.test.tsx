import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const GUEST = "ask-guest:7b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e"
const A = "0x00000000000000000000000000000000000000a1"
const B = "0x00000000000000000000000000000000000000b2"

const state = vi.hoisted(() => ({
  count: 0,
  countQuery: vi.fn(),
  claim: vi.fn(),
  authenticated: true,
  client: null as unknown,
}))
vi.mock("@/convex/_generated/api", () => ({
  api: { askAI: { guestChatCount: "askAI.guestChatCount", claimGuestThreads: "askAI.claimGuestThreads" } },
}))
vi.mock("convex/react", () => ({
  // One client for the page, as Convex gives.
  useConvex: () => (state.client ??= { query: (...args: unknown[]) => state.countQuery(...args) }),
  useConvexAuth: () => ({ isAuthenticated: state.authenticated, isLoading: false }),
  useMutation: () => state.claim,
}))

import { AskAIKeepChatsCard } from "../components/ask-ai-keep-chats-card"
import { keepChatsDeclined } from "../claim-guest-threads"

const fetchMock = vi.fn()
const proof = (wallet: string) => ({ guestSubject: GUEST, expiresAt: Date.now() + 60_000, proof: `proof-${wallet}` })

async function show(wallet = A) {
  fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ claim: proof(wallet) }) }))
  const view = render(<AskAIKeepChatsCard wallet={wallet} />)
  await act(async () => {})
  return view
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock)
  state.count = 3
  state.authenticated = true
  state.countQuery.mockImplementation(async () => ({ count: state.count }))
  state.claim.mockResolvedValue({ moved: 3, done: true })
})
afterEach(() => {
  cleanup()
  fetchMock.mockReset()
  state.countQuery.mockReset()
  state.claim.mockReset()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe("the card that offers a guest's chats after sign-in", () => {
  it("asks first, and moves nothing until Keep", async () => {
    await show()
    expect(screen.getByText("Keep your 3 chats from before you signed in?")).toBeTruthy()
    expect(state.countQuery).toHaveBeenCalledWith("askAI.guestChatCount", expect.objectContaining({ guestSubject: GUEST }))
    expect(state.claim).not.toHaveBeenCalled()

    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Keep" })))
    // A fresh proof for the move, then the existing move until it is done.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(state.claim).toHaveBeenCalledWith(expect.objectContaining({ guestSubject: GUEST, proof: `proof-${A}` }))
    expect(screen.queryByTestId("ask-ai-keep-chats")).toBeNull()
  })

  it("names one chat as one", async () => {
    state.count = 1
    await show()
    expect(screen.getByText("Keep your chat from before you signed in?")).toBeTruthy()
  })

  it("Not now moves nothing and does not come back for that wallet and guest", async () => {
    await show()
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    expect(screen.queryByTestId("ask-ai-keep-chats")).toBeNull()
    expect(state.claim).not.toHaveBeenCalled()
    expect(keepChatsDeclined(A, GUEST)).toBe(true)
    cleanup()

    state.countQuery.mockClear()
    await show()
    expect(screen.queryByTestId("ask-ai-keep-chats")).toBeNull()
    expect(state.countQuery).not.toHaveBeenCalled()
  })

  it("another wallet on the same browser is still asked, while the guest has chats", async () => {
    window.localStorage.setItem(`avana.ask-ai.keep-chats-declined.${A}.${GUEST}`, "1")
    await show(B)
    expect(screen.getByTestId("ask-ai-keep-chats")).toBeTruthy()
  })

  it("shows nothing once the guest has no chats left", async () => {
    state.count = 0
    await show()
    expect(screen.queryByTestId("ask-ai-keep-chats")).toBeNull()
  })

  it("shows nothing when the count is refused (no proof, or not signed in as the wallet yet)", async () => {
    state.countQuery.mockRejectedValue(new Error("ASK_AI_CLAIM_INVALID"))
    await show()
    expect(screen.queryByTestId("ask-ai-keep-chats")).toBeNull()
    cleanup()
    state.authenticated = false
    state.countQuery.mockClear()
    await show()
    expect(state.countQuery).not.toHaveBeenCalled()
  })

  it("a move that fails leaves the card to try again", async () => {
    state.claim.mockRejectedValueOnce(new Error("network"))
    await show()
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Keep" })))
    expect(screen.getByTestId("ask-ai-keep-chats")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Keep" }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe("the card's words in every language", () => {
  const CODES = ["ar", "de", "es", "fr", "hi", "id", "ja", "ko", "nl", "pt", "ru", "tr", "zh"] as const
  it.each(CODES)("%s has them, the count kept", async (code) => {
    const dict = ((await import(`../../lib/i18n/locales/${code}.ts`)) as { default: Record<string, string | undefined> }).default
    for (const key of ["Keep your chat from before you signed in?", "Keep", "Not now"]) expect(dict[key], key).toBeTruthy()
    expect(dict["Keep your {count} chats from before you signed in?"]).toContain("{count}")
  })
})
