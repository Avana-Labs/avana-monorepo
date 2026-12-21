import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { clearSiweToken, setSiweSession } from "../auth-store"
import { siweConfig } from "../connectkit-siwe"

/** S7-109: ConnectKit asks for a sign-in nonce on every page and every 5 minutes, for signed-in wallets too. */
const WALLET = "0x00000000000000000000000000000000000000a1"
const NONCE = "abcdef1234567890"
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ nonce: NONCE })))

beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  clearSiweToken()
  vi.unstubAllGlobals()
})

it("asks the server for a nonce when the wallet is signed out", async () => {
  expect(await siweConfig.getNonce()).toBe(NONCE)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it("asks for none while the wallet is signed in, and still signs a real one if it must sign in again", async () => {
  setSiweSession(WALLET)
  const placeholder = await siweConfig.getNonce()
  expect(fetchMock).not.toHaveBeenCalled()
  const message = await siweConfig.createMessage({ nonce: placeholder, address: WALLET, chainId: 11155111 })
  expect(message).toContain(`Nonce: ${NONCE}`)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
