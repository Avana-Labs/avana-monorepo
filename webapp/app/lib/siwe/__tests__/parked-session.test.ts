import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearSiweToken,
  getSiweSession,
  parkSiweSession,
  parkedSiweWallet,
  resumeSiweSession,
  setSiweSession,
} from "@/app/lib/siwe/auth-store"
import { SIWE_PARKED_COOKIE, shouldParkSignIn, unparkedSession } from "@/app/lib/siwe/parked"

const WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8"
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc"

function liveJwt() {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })).toString("base64url")
  return `header.${payload}.sig`
}

function parkedCookie(): string | undefined {
  return document.cookie
    .split("; ")
    .find((part) => part.startsWith(`${SIWE_PARKED_COOKIE}=`))
    ?.slice(SIWE_PARKED_COOKIE.length + 1)
}

describe("a disconnect parks the sign-in (#40) without painting the wallet", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock)
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ token: liveJwt(), wallet: WALLET }) })
    setSiweSession(WALLET)
    parkSiweSession()
  })

  afterEach(() => {
    clearSiweToken()
    fetchMock.mockReset()
    vi.unstubAllGlobals()
  })

  it("forgets the wallet and marks it parked for the server", () => {
    expect(getSiweSession()).toBeNull()
    expect(parkedSiweWallet()).toBe(WALLET)
    expect(parkedCookie()).toBe(WALLET)
  })

  it("stays signed out while no wallet is connected (ConnectKit reads the session right after a disconnect)", async () => {
    await expect(resumeSiweSession(undefined)).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(getSiweSession()).toBeNull()
    expect(parkedSiweWallet()).toBe(WALLET)
  })

  it("does not hand the parked sign-in to another connected wallet", async () => {
    await expect(resumeSiweSession(OTHER)).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(getSiweSession()).toBeNull()
  })

  it("restores it without a signature when the same wallet reconnects, and clears the mark", async () => {
    await expect(resumeSiweSession(WALLET.toUpperCase().replace("0X", "0x"))).resolves.toEqual({ wallet: WALLET })
    expect(getSiweSession()).toEqual({ wallet: WALLET })
    expect(parkedSiweWallet()).toBeNull()
    expect(parkedCookie()).toBeUndefined()
  })

  it("a new sign-in clears the mark", () => {
    setSiweSession(OTHER)
    expect(parkedSiweWallet()).toBeNull()
    expect(parkedCookie()).toBeUndefined()
  })
})

describe("the server's session for a page load", () => {
  it("drops the session of the wallet the browser parked", () => {
    expect(unparkedSession({ wallet: WALLET }, WALLET.toUpperCase())).toBeNull()
  })

  it("keeps any other session, and the session when nothing is parked", () => {
    expect(unparkedSession({ wallet: WALLET }, OTHER)).toEqual({ wallet: WALLET })
    expect(unparkedSession({ wallet: WALLET }, undefined)).toEqual({ wallet: WALLET })
    expect(unparkedSession(null, WALLET)).toBeNull()
  })
})

describe("a sign-in with no wallet behind it", () => {
  it("is parked once wagmi finishes reconnecting or connecting and finds no wallet", () => {
    expect(shouldParkSignIn("reconnecting", "disconnected", true)).toBe(true)
    expect(shouldParkSignIn("connecting", "disconnected", true)).toBe(true)
  })

  it("is kept before wagmi has tried, while it connects, and once a wallet is connected", () => {
    expect(shouldParkSignIn(undefined, "disconnected", true)).toBe(false)
    expect(shouldParkSignIn("disconnected", "reconnecting", true)).toBe(false)
    expect(shouldParkSignIn("reconnecting", "connected", true)).toBe(false)
  })

  it("does nothing when no one is signed in", () => {
    expect(shouldParkSignIn("reconnecting", "disconnected", false)).toBe(false)
  })
})
