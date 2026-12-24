// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Fee points: the `FeePaid` events the Avana routers emit for the wallet in a confirmed transaction's receipt,
// priced at the Hub asset's price: 1 point per whole dollar, once per transaction.
import { convexTest } from "convex-test"
import { keccak256, toBytes } from "viem"
import { describe, expect, test } from "vitest"
import { fixtureHubAsset } from "@avana/services-common/fixtures"
import { internal, api } from "../../convex/_generated/api"
import { awardFeePoints, FEE_PAID_TOPIC, feesPaid, feeUsdOf, type ReceiptLog } from "../../convex/lib/feePoints"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0xAbC0000000000000000000000000000000000001"
const ROUTER = "0x00000000000000000000000000000000000000A1"
const RECIPIENT = "0x00000000000000000000000000000000000000f1"
const TOKEN = fixtureHubAsset.underlying.toLowerCase()
const TX = `0x${"ab".repeat(32)}`
const pad = (a: string) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`
const word = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`
const paid = (router: string, wallet: string, token: string, value: bigint): ReceiptLog => ({
  address: router,
  topics: [FEE_PAID_TOPIC, pad(wallet), `0x${"ab".repeat(4)}${"0".repeat(56)}`, pad(token)],
  data: `${word(value)}${pad(RECIPIENT).slice(2)}`,
})

describe("the fees in a receipt", () => {
  test("the topic is the Avana routers' FeePaid event", () => {
    expect(keccak256(toBytes("FeePaid(address,bytes4,address,uint256,address)"))).toBe(FEE_PAID_TOPIC)
  })

  test("keeps what our routers say the wallet paid, summed per token, and nothing else", () => {
    const other = "0x00000000000000000000000000000000000000e2"
    const logs: ReceiptLog[] = [
      paid(ROUTER, WALLET, TOKEN, 1_000_000n),
      paid(ROUTER.toLowerCase(), WALLET, TOKEN, 500_000n),
      paid(ROUTER, WALLET, other, 7n),
      paid(ROUTER, other, TOKEN, 9n),
      // The same event from a contract of the caller's own, and a plain transfer to the fee wallet.
      paid(other, WALLET, TOKEN, 9n),
      { address: TOKEN, topics: [keccak256(toBytes("Transfer(address,address,uint256)")), pad(WALLET), pad(RECIPIENT)], data: word(5n) },
      { ...paid(ROUTER, WALLET, TOKEN, 9n), data: "0x" },
    ]
    expect(feesPaid(logs, WALLET, [ROUTER]).sort((x, y) => x.token.localeCompare(y.token))).toEqual(
      [
        { token: TOKEN, amount: "1500000" },
        { token: other, amount: "7" },
      ].sort((x, y) => x.token.localeCompare(y.token)),
    )
    expect(feesPaid([], WALLET, [ROUTER])).toEqual([])
  })
})

async function seeded() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert("hubAssets", { ...fixtureHubAsset, slug: "usdc", updatedAt: 0, decimals: 6, priceUsd8: "100000000", lendReserves: [...fixtureHubAsset.lendReserves] })
  })
  return t
}

describe("fee points", () => {
  test("values the transfers at the Hub asset price and ignores a token with no price", async () => {
    const t = await seeded()
    const usd = await t.run((ctx) =>
      feeUsdOf(ctx, fixtureHubAsset.chainId, [
        { token: TOKEN, amount: "12500000" },
        { token: "0x00000000000000000000000000000000000000e2", amount: "999" },
        { token: TOKEN, amount: "oops" },
      ]),
    )
    expect(usd).toBe(12.5)
  })

  test("awards one point per whole dollar, once per transaction", async () => {
    const t = await seeded()
    const transfers = [{ token: TOKEN, amount: "12500000" }]
    const chainId = fixtureHubAsset.chainId
    const first = await t.mutation(internal.intents.awardFee, { wallet: WALLET, chainId, txHash: TX, transfers })
    const again = await t.mutation(internal.intents.awardFee, { wallet: WALLET, chainId, txHash: TX.toUpperCase().replace("0X", "0x"), transfers })
    expect([first, again]).toEqual([12, 0])
    const small = await t.run((ctx) => awardFeePoints(ctx, { wallet: WALLET, chainId, txHash: `0x${"cd".repeat(32)}`, transfers: [{ token: TOKEN, amount: "900000" }], at: 1 }))
    expect(small).toBe(0)
    expect(await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET })).toMatchObject({ feePoints: 12, questPoints: 0 })
  })
})
