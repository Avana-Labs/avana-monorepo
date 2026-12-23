import { getAddress, parseEther } from "viem"
import { beforeEach, describe, expect, it } from "vitest"
import type { Faucet } from "../faucet"
import { faucetHealth, forgetFaucetHealth, HEALTH_FRESH_MS } from "../health"
import { LOW_AT_GRANTS, readStock, type FaucetStock } from "../stock"
import { grantOptions, SIGNER, SYMBOLS, world } from "./fixtures"

// The fixture's grant: 0.005 ETH of gas plus 0.02 of fees, and 10 of every token, all from stock (the deployer mints).

describe("readStock", () => {
  it("counts the grants ETH and every stocked token still cover", async () => {
    const stock = await readStock(grantOptions(world({ balance: parseEther("10") })))
    expect(stock.wallet).toBe(SIGNER)
    expect(stock.eth).toBe("10")
    expect(stock.ethGrantsLeft).toBe(400)
    expect(stock.tokens.map((t) => t.symbol)).toEqual([...SYMBOLS])
    expect(stock.tokens.every((t) => t.grantsLeft === 100_000)).toBe(true)
    expect(stock.low).toEqual([])
  })

  it("names ETH and each token below the threshold", async () => {
    const stock = await readStock(grantOptions(world({ balance: parseEther("1"), stock: { USDC: 500, LINK: 999 } })))
    expect(stock.ethGrantsLeft).toBe(40)
    expect(stock.tokens.find((t) => t.symbol === "USDC")?.grantsLeft).toBe(50)
    expect(stock.tokens.find((t) => t.symbol === "LINK")?.grantsLeft).toBe(99)
    expect(stock.low).toEqual(["ETH", "USDC", "LINK"])
    expect(LOW_AT_GRANTS).toBe(100)
  })

  it("needs no stock of a token the faucet mints", async () => {
    const w = world({ balance: parseEther("10"), stock: { USDC: 0 } })
    const minter = { ...w.minter, address: getAddress("0x0000000000000000000000000000000000000bad") }
    const stock = await readStock(grantOptions({ rpc: w.rpc, minter }))
    expect(stock.tokens.every((t) => t.grantsLeft === null)).toBe(true)
    expect(stock.low).toEqual([])
  })
})

describe("faucetHealth", () => {
  const stockOf = (low: string[]): FaucetStock => ({ chainId: 1, wallet: SIGNER, eth: "1", ethGrantsLeft: 1, tokens: [], low })
  const faucetWith = (stock: () => Promise<FaucetStock | null>) => ({ stock }) as unknown as Faucet
  let clock = 0
  const now = () => clock

  beforeEach(() => {
    forgetFaucetHealth()
    clock = 1_000_000
  })

  it("is 200 while nothing is low, 503 naming what is", async () => {
    expect(await faucetHealth(() => faucetWith(async () => stockOf([])), now)).toMatchObject({ status: 200, body: { ok: true } })
    forgetFaucetHealth()
    const low = await faucetHealth(() => faucetWith(async () => stockOf(["ETH", "USDC"])), now)
    expect(low).toMatchObject({ status: 503, body: { ok: false, error: "faucet low on ETH, USDC" } })
  })

  it("is 404 without a faucet", async () => {
    expect((await faucetHealth(() => null, now)).status).toBe(404)
  })

  it("is 503 when the stock cannot be read, and never repeats the RPC URL", async () => {
    const logs: string[] = []
    const health = await faucetHealth(
      () => faucetWith(async () => Promise.reject(new Error("request to https://rpc.example/key123 failed"))),
      now,
      (m) => logs.push(m),
    )
    expect(health).toMatchObject({ status: 503, body: { error: "the faucet's balance could not be read" } })
    expect(JSON.stringify(health)).not.toContain("key123")
    expect(logs.join(" ")).not.toContain("key123")
  })

  it("reads at most once a minute", async () => {
    let reads = 0
    const faucet = () => faucetWith(async () => (reads++, stockOf([])))
    await Promise.all([faucetHealth(faucet, now), faucetHealth(faucet, now)])
    clock += HEALTH_FRESH_MS - 1
    await faucetHealth(faucet, now)
    expect(reads).toBe(1)
    clock += 1
    await faucetHealth(faucet, now)
    expect(reads).toBe(2)
  })
})
