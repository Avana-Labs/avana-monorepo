// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"

const IDS = [1, 8453, 11155111, 84532, 31337, 31338, 10, 0]

async function answers() {
  vi.resetModules()
  const [{ hasChainRpc }, { APP_CHAINS }] = await Promise.all([import("../chain-rpc"), import("@/app/lib/web3/target-chain")])
  return IDS.map((id) => ({ id, light: hasChainRpc(id), client: Boolean(APP_CHAINS.find((c) => c.id === id)?.rpcUrls.default.http[0]) }))
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// The first import of the chain definitions takes a few seconds.
describe("whether a chain is read, without the read client's code", { timeout: 30_000 }, () => {
  const cases: Record<string, Record<string, string>> = {
    "the default chains, no RPC set": {},
    "test networks with their RPCs": {
      NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID: "11155111",
      NEXT_PUBLIC_AVANA_BASE_CHAIN_ID: "84532",
      RPC_ETHEREUM: "https://ethereum.example",
      RPC_BASE: "https://base.example",
    },
    "a test network without its RPC": { NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID: "11155111", RPC_ETHEREUM: "" },
    "one local chain": { NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID: "31337", NEXT_PUBLIC_AVANA_ENABLED_CHAINS: "ethereum", NEXT_PUBLIC_RPC_ETHEREUM: "http://127.0.0.1:8545" },
  }
  for (const [name, env] of Object.entries(cases)) {
    it(`answers as the read client does on the server: ${name}`, async () => {
      for (const [key, value] of Object.entries({ RPC_ETHEREUM: "", RPC_BASE: "", NEXT_PUBLIC_RPC_ETHEREUM: "", NEXT_PUBLIC_RPC_BASE: "", ...env })) vi.stubEnv(key, value)
      for (const row of await answers()) expect(row.light, `chain ${row.id}`).toBe(row.client)
    })
  }

  it("answers as the read client does in a browser", async () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    vi.stubGlobal("window", { location: { origin: "https://app.example" } })
    const rows = await answers()
    for (const row of rows) expect(row.light, `chain ${row.id}`).toBe(row.client)
    expect(rows.find((row) => row.id === 11155111)?.light).toBe(true)
  })
})

describe("the default chain's id and name, without the chain definitions", { timeout: 30_000 }, () => {
  for (const env of [{}, { NEXT_PUBLIC_AVANA_CHAIN_ID: "8453" }, { NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID: "11155111" }, { NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID: "31337", NEXT_PUBLIC_AVANA_ENABLED_CHAINS: "ethereum" }]) {
    it(`match target-chain's: ${JSON.stringify(env)}`, async () => {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
      vi.resetModules()
      const [{ chainIds, defaultChainKey, walletChainName }, { TARGET_CHAIN_ID, TARGET_CHAIN_NAME }] = await Promise.all([
        import("@/app/lib/chains"),
        import("@/app/lib/web3/target-chain"),
      ])
      expect(chainIds()[defaultChainKey()]).toBe(TARGET_CHAIN_ID)
      expect(walletChainName(defaultChainKey())).toBe(TARGET_CHAIN_NAME)
    })
  }
})
