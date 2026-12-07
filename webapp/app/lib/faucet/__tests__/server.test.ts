import { generatePrivateKey } from "viem/accounts"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { faucetFromEnv } from "../server"

/** The faucet's settings: off unless the key, the Convex secret and a chain's RPC are set; never on a chain of real assets. */

// Made at run time: no key is written in the repository.
const KEY = generatePrivateKey()
const SECRET = "s".repeat(32)
const base = { FAUCET_SIGNER_PRIVATE_KEY: KEY, CONVEX_FAUCET_SECRET: SECRET, CONVEX_URL: "https://example.convex.cloud", FAUCET_RPC_ETHEREUM: "http://127.0.0.1:8545" }

describe("faucetFromEnv", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "999")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "998")
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("serves each chain that has an RPC", () => {
    expect(faucetFromEnv(base)?.chains()).toEqual(["ethereum"])
    expect(faucetFromEnv({ ...base, FAUCET_RPC_BASE: "http://127.0.0.1:8546" })?.chains()).toEqual(["ethereum", "base"])
  })

  it("is off without the key, the Convex secret, Convex or any chain RPC", () => {
    expect(faucetFromEnv({ ...base, FAUCET_SIGNER_PRIVATE_KEY: "" })).toBeNull()
    expect(faucetFromEnv({ ...base, CONVEX_FAUCET_SECRET: "short" })).toBeNull()
    expect(faucetFromEnv({ ...base, CONVEX_URL: "" })).toBeNull()
    expect(faucetFromEnv({ ...base, FAUCET_RPC_ETHEREUM: "" })).toBeNull()
  })

  it("never serves a chain of real assets", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    expect(faucetFromEnv(base)).toBeNull()
  })

  it("refuses a malformed key or gas amount without repeating the key", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const bad = `${KEY.slice(0, 40)}zz`
    expect(faucetFromEnv({ ...base, FAUCET_SIGNER_PRIVATE_KEY: bad })).toBeNull()
    expect(faucetFromEnv({ ...base, FAUCET_GAS_ETH: "lots" })).toBeNull()
    const logged = log.mock.calls.flat().join(" ")
    expect(logged).toMatch(/FAUCET_SIGNER_PRIVATE_KEY/)
    expect(logged).not.toContain(KEY.slice(2, 20))
  })
})
