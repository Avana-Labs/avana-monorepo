import { aaveAdapterAbi, avanaBorrowRouterAbi, lpVaultAbi, vaultTokenAbi } from "@avana/protocol/abis"
import { erc20Abi, type Address, type Hex } from "viem"
import { describe, expect, it } from "vitest"
import { chainReceiptView, type ChainReceiptFacts } from "@/app/lib/transactions/chain-receipt-view"
import { decodeReceiptAction, type ReceiptLog, type ReceiptTx, type TrustedContracts } from "@/app/lib/transactions/decode-action"
import { resolveAction, type ReceiptReader } from "@/app/lib/transactions/resolve-action"
import { withListedAdapters } from "@/app/lib/transactions/use-chain-receipt"
import receipts from "./fixtures/sepolia-receipts.json"

/*
 * Real Sepolia receipts (eth_getTransactionReceipt, logs kept as address/topics/data; the calldata cut to its selector)
 * of the transactions the 23 Dec Fable review found mislabelled (rows 1, 2 and 9): a wallet batch that pledged and
 * looped, one that pledged and borrowed, batches that pledged or took the position back without any router event,
 * and a 1-unit borrow made through a delegation. The chain's own figures are in each expectation.
 */

type Fixture = { block: number; tx: ReceiptTx; logs: ReceiptLog[] }
const RECEIPTS = receipts as unknown as Record<string, Fixture>
const receipt = (prefix: string): Fixture & { hash: Hex } => {
  const hash = Object.keys(RECEIPTS).find((key) => key.startsWith(prefix))
  if (!hash) throw new Error(`no fixture ${prefix}`)
  return { ...RECEIPTS[hash]!, hash: hash as Hex }
}

const BORROW_ROUTER: Address = "0x93a15835c4539ddab78acfdd707c726854f2a9fb"
const ACTION_ROUTER: Address = "0x1000000000000000000000000000000000000001"
const ADAPTER: Address = "0x7f920e2788b5875ddb3874bc49f44a79e09e21fb"
const LP_VAULT: Address = "0x0625e2e96534e7aaabc57c3e44557e4a66d4448d"
const FEE_RECIPIENT: Address = "0xa7669be9e8335e2c86589db90d91635db1f6ce1b"
const USDC: Address = "0x8568ab70011e5ffec977259db83aa249e48412a0"
const USDT: Address = "0xf658d36a34fdb8614cf1cbbc8be5628972612c65"
const VAULT_TOKEN: Address = "0x402d0e6668e64f76460c5a9add96cb3ef57b8533"
const NPM: Address = "0x429ba70129df741b2ca2a85bc3a2a3328e5c09b4"
const WALLET: Address = "0x374409e81f1dc0b627b130a6e2b4396dbaf6d8dd"

/** The trust `withListedAdapters` reads on chain: the borrow router lists the adapter, its fee recipient. */
const TRUSTED: TrustedContracts = {
  routers: [ACTION_ROUTER, BORROW_ROUTER],
  adapters: [ADAPTER],
  feeRecipients: [FEE_RECIPIENT],
}

/** Addresses as one case and amounts as strings, so an expectation reads like the chain's figures. */
const plainOf = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value, (_key, item) =>
      typeof item === "bigint" ? item.toString() : typeof item === "string" ? item.toLowerCase() : item,
    ),
  )

const decode = (prefix: string, trusted: TrustedContracts = TRUSTED) => {
  const { tx, logs } = receipt(prefix)
  return decodeReceiptAction({ tx, logs, trusted })
}

/** The chain's view calls the receipt makes, answered as Sepolia answered them on 23 Dec. */
const reader: ReceiptReader & { calls: string[] } = {
  calls: [],
  async readContract(call: { address: Address; functionName: string; args?: readonly unknown[] }) {
    const address = call.address.toLowerCase()
    reader.calls.push(`${address}.${call.functionName}`)
    if (call.functionName === "symbol") {
      const symbol = { [USDC]: "USDC", [USDT]: "USDT", [VAULT_TOKEN]: "avuniv4-loop-USDC-USDT-C" }[address]
      if (symbol) return symbol
    }
    if (call.functionName === "decimals") {
      const decimals = { [USDC]: 6, [USDT]: 6, [VAULT_TOKEN]: 7 }[address]
      if (decimals !== undefined) return decimals
    }
    if (address === ADAPTER && call.functionName === "LP_VAULT") return LP_VAULT
    if (address === LP_VAULT && call.functionName === "getMarket") return { token0: USDC, token1: USDT }
    if (address === VAULT_TOKEN && call.functionName === "marketId") return 104n
    throw new Error(`unexpected read ${address}.${call.functionName}`)
  },
} as never

const facts = (prefix: string): ChainReceiptFacts => {
  const { hash, tx, block } = receipt(prefix)
  return {
    hash,
    status: "success",
    from: tx.from,
    to: tx.to,
    blockNumber: BigInt(block),
    timestampMs: 1_766_400_000_000,
    confirmations: 10,
    gasUsed: 1_000_000n,
    feeWei: 10n ** 15n,
  }
}

const prices: Record<string, number> = { USDC: 1, USDT: 1, ETH: 3_000 }
const receiptOf = async (prefix: string) =>
  chainReceiptView({
    facts: facts(prefix),
    action: await resolveAction(decode(prefix), reader),
    priceOf: (symbol) => prices[symbol],
  })

describe("Sepolia receipts: a batch of several actions (Fable 23 Dec, row 1)", () => {
  it("reads the Loop that pledged first as the Loop: its debt, the pledge as a second action, both fees", () => {
    // 0x7127bb66…e525: pledge (router FeePaid 1.584104 USDC), then loop (FeePaid 1.583853 USDC); LoopExecuted
    // totals.borrowed 1,979.817422 USDC (draws of 1,773.206685 and 206.610737, 1 unit refunded).
    expect(plainOf(decode("0x7127bb66"))).toMatchObject({
      kind: "loop",
      wallet: WALLET,
      amounts: [{ source: { token: USDC }, amount: "1979817422" }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: "104" },
      fees: [{ source: { token: USDC }, amount: "3167957" }],
      legs: [
        {
          kind: "pledge",
          amounts: [{ source: { token: VAULT_TOKEN }, amount: "2400681038", unit: "lp" }],
          market: { kind: "lp-market", adapter: ADAPTER, marketId: "104" },
          nft: { collection: NPM, tokenId: "43315" },
        },
      ],
    })
  })

  it("shows the Loop's receipt with the debt, the pledge and the 3.17 USDC fee", async () => {
    const data = await receiptOf("0x7127bb66")
    expect(data).toMatchObject({
      title: "Loop successful",
      amountRowLabel: "Loop",
      amountLabel: "1,979.82 USDC",
      marketValue: "USDC / USDT",
      platformFeeTokens: "3.17 USDC",
      walletSends: "USDC / USDT LP",
      receiptRows: [{ id: "leg-0", label: "Pledge", value: "240.07 USDC / USDT LP" }],
    })
    expect(data.platformFeeUsd).toBeCloseTo(3.167957, 6)
  })

  it("reads a pledge and borrow as the borrow, with the pledge beside it and both fees", async () => {
    // 0x26e15b52…: the pledge called the adapter itself and paid 1.98013 USDC to the fee recipient; the borrow went
    // through the router (200.00009 USDC, FeePaid 0.2 USDC).
    expect(plainOf(decode("0x26e15b52"))).toMatchObject({
      kind: "borrow",
      amounts: [{ source: { token: USDC }, amount: "200000090" }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: "104" },
      fees: [{ source: { token: USDC }, amount: "2180130" }],
      legs: [{ kind: "pledge", amounts: [{ amount: "2400681038", unit: "lp" }], nft: { tokenId: "43315" } }],
    })
    expect(await receiptOf("0x26e15b52")).toMatchObject({
      title: "Borrow successful",
      amountLabel: "200.00 USDC",
      walletSends: "USDC / USDT LP",
      walletReceives: "197.82 USDC",
      platformFeeTokens: "2.18 USDC",
      receiptRows: [{ label: "Pledge", value: "240.07 USDC / USDT LP" }],
    })
  })
})

describe("Sepolia receipts: wallet batches with no router event (Fable 23 Dec, row 2)", () => {
  it.each(["0x45fea106", "0x8024ed51"])("reads %s as a pledge of 240.07 LP with its fee", async (prefix) => {
    const fee = prefix === "0x45fea106" ? "1980130" : "1584104"
    expect(plainOf(decode(prefix))).toMatchObject({
      kind: "pledge",
      wallet: WALLET,
      amounts: [{ source: { token: VAULT_TOKEN }, amount: "2400681038", unit: "lp" }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: "104" },
      nft: { collection: NPM, tokenId: "43315" },
      fees: [{ source: { token: USDC }, amount: fee }],
    })
    const data = await receiptOf(prefix)
    expect(data).toMatchObject({
      title: "Pledge successful",
      symbol: "USDC",
      pairSymbol: "USDT",
      amountRowLabel: "Pledge",
      amountLabel: "240.07 USDC / USDT LP",
      marketValue: "USDC / USDT",
      walletSends: "USDC / USDT LP",
      platformFeeTokens: prefix === "0x45fea106" ? "1.98 USDC" : "1.58 USDC",
    })
    expect(data.receiptRows).toBeUndefined()
  })

  it.each(["0x1922ecf7", "0x5f9fa782", "0x68da3ef3"])(
    "reads %s as the position taken back: 240.07 LP, the NFT and its fee",
    async (prefix) => {
      expect(plainOf(decode(prefix))).toMatchObject({
        kind: "remove",
        amounts: [{ source: { token: VAULT_TOKEN }, amount: "2400681038", unit: "lp" }],
        market: { kind: "vault-token", adapter: ADAPTER, vaultToken: VAULT_TOKEN },
        nft: { collection: NPM, tokenId: "43315" },
        fees: [{ source: { token: USDC }, amount: "1980130" }],
      })
      expect(await receiptOf(prefix)).toMatchObject({
        title: "Remove successful",
        amountRowLabel: "Remove",
        amountLabel: "240.07 USDC / USDT LP",
        marketValue: "USDC / USDT",
        walletReceives: "USDC / USDT LP",
        platformFeeTokens: "1.98 USDC",
      })
    },
  )

  it("keeps the same logs a plain transaction when no router lists the adapter", () => {
    for (const prefix of ["0x45fea106", "0x1922ecf7", "0x0cf3222c"]) {
      expect(decode(prefix, { ...TRUSTED, adapters: [] })).toMatchObject({ kind: "transaction", amounts: [], fees: [] })
      // Before the adapters are read, only a router's own transaction reads adapter events.
      expect(decode(prefix, { routers: TRUSTED.routers }).kind).toBe("transaction")
    }
  })
})

describe("Sepolia receipts: a 1-unit borrow through a delegation (Fable 23 Dec, row 9)", () => {
  it("names the borrow and its 0.000001 USDC", async () => {
    // 0x0cf3222c…: sent to the delegation manager, which called the router; a zero fee emits no FeePaid.
    expect(plainOf(decode("0x0cf3222c"))).toMatchObject({
      kind: "borrow",
      wallet: "0x889301a5a49f6a1e3543c84da9e21979be856156",
      amounts: [{ source: { token: USDC }, amount: "1" }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: "1" },
      fees: [],
    })
    expect(await receiptOf("0x0cf3222c")).toMatchObject({
      title: "Borrow successful",
      amountRowLabel: "Borrow",
      amountLabel: "0.000001 USDC",
      marketValue: "USDC / USDT",
    })
  })
})

describe("withListedAdapters", () => {
  const listed = (kinds: Record<string, number>) => {
    const calls: string[] = []
    return {
      calls,
      client: {
        async readContract(call: { address: Address; functionName: string; args?: readonly unknown[] }) {
          calls.push(`${call.address.toLowerCase()}.${call.functionName}`)
          if (call.functionName === "targetKind") return kinds[`${call.address.toLowerCase()}:${String(call.args?.[0]).toLowerCase()}`] ?? 0
          if (call.functionName === "feeRecipient") return FEE_RECIPIENT
          throw new Error("unexpected read")
        },
      } as never,
    }
  }

  it("trusts an emitter of adapter events only when a router lists it as an adapter, and reads the fee recipient", async () => {
    const { logs } = receipt("0x45fea106")
    const { client, calls } = listed({ [`${BORROW_ROUTER}:${ADAPTER}`]: 1 })
    expect(await withListedAdapters(client, logs, { routers: [ACTION_ROUTER, BORROW_ROUTER] })).toEqual({
      routers: [ACTION_ROUTER, BORROW_ROUTER],
      adapters: [ADAPTER],
      feeRecipients: [FEE_RECIPIENT],
    })
    // One emitter of adapter events, asked of both routers, then the fee recipient of both.
    expect(calls.filter((call) => call.endsWith(".targetKind"))).toHaveLength(2)
  })

  it("lists none for an emitter the routers do not list, and keeps the trust as it was when a read fails", async () => {
    const { logs } = receipt("0x45fea106")
    const none = await withListedAdapters(listed({}).client, logs, { routers: [BORROW_ROUTER] })
    expect(none).toEqual({ routers: [BORROW_ROUTER], adapters: [], feeRecipients: [] })
    const failing = { readContract: async () => Promise.reject(new Error("rpc down")) } as never
    expect(await withListedAdapters(failing, logs, { routers: [BORROW_ROUTER] })).toEqual({ routers: [BORROW_ROUTER] })
  })

  it("reads nothing before the routers are known or when no log is an adapter event", async () => {
    const { client, calls } = listed({})
    await withListedAdapters(client, receipt("0x45fea106").logs, { routers: [] })
    await withListedAdapters(client, [], { routers: [BORROW_ROUTER] })
    expect(calls).toEqual([])
  })

  it("asks the routers' own registry, the ABI the contracts publish", () => {
    const names = (abi: readonly { type: string; name?: string }[]) => abi.filter((item) => item.type === "function").map((item) => item.name)
    expect(names(avanaBorrowRouterAbi)).toEqual(expect.arrayContaining(["targetKind", "feeRecipient"]))
    expect(names(vaultTokenAbi)).toContain("marketId")
    expect(names(aaveAdapterAbi)).toContain("LP_VAULT")
    expect(names(lpVaultAbi)).toContain("getMarket")
    expect(names(erc20Abi)).toContain("symbol")
  })
})
