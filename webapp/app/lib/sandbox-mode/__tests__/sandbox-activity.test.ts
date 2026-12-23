import { describe, expect, it } from "vitest"
import schema from "@sandbox/app/lib/sandbox-engine/schema"
import { MemoryDatabase, type IndexMap } from "@sandbox/app/lib/sandbox-engine/runtime/db"
import { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { mapSandboxActivityRows, type SandboxActivityItem } from "../sandbox-activity"

const item = (overrides: Partial<SandboxActivityItem>): SandboxActivityItem => ({
  id: "t1",
  product: "lend",
  kind: "deposit",
  status: "success",
  amountUsd: 1_000,
  marketSlug: "usdc",
  hash: "0xabc",
  at: Date.UTC(2026, 11, 4, 5, 0),
  ...overrides,
})

// V32: Portfolio's Activity listed only the seeded supplies; the visitor's own Sandbox actions never showed.
describe("the Sandbox engine's activity as feed rows", () => {
  it("names each action as the indexed feed does, with its pair or token and its receipt hash", () => {
    const rows = mapSandboxActivityRows([
      item({ id: "a", product: "multiply", kind: "multiply", marketSlug: "usdc-gho--gho", amountUsd: 4_494 }),
      item({ id: "b", product: "multiply", kind: "deleverage", marketSlug: "cbbtc-wbtc--wbtc", amountUsd: -17_070 }),
      item({ id: "c", product: "lend", kind: "withdraw", marketSlug: "ethereum-hub:usdc" }),
      item({ id: "d", product: "borrow", kind: "deposit", marketSlug: "weth-usdc" }),
      item({ id: "e", product: "borrow", kind: "borrow", marketSlug: "gho" }),
      item({ id: "f", product: "umbrella", kind: "startCooldown", marketSlug: "gho" }),
    ])
    expect(rows.map((row) => [row.product, row.kind, row.primaryLabel])).toEqual([
      ["pool", "loop", "USDC / GHO"],
      ["pool", "deleverage", "cbBTC / WBTC"],
      ["lend", "withdraw", "USDC"],
      ["pool", "pledge", "WETH / USDC"],
      ["borrow", "borrow", "GHO"],
      ["lend", "startCooldown", "GHO"],
    ])
    expect(rows[1]).toMatchObject({ amountUsd: 17_070, txHash: "0xabc", status: "confirmed", marketId: "cbbtc-wbtc--wbtc" })
    expect(rows[0]!.at).toBe("2026-12-04T05:00:00.000Z")
  })

  it("leaves out failed actions and other onboarding rows", () => {
    expect(
      mapSandboxActivityRows([item({ status: "failed" }), item({ product: "onboarding", kind: "starter_grant" })]),
    ).toEqual([])
  })

  it("lists the starter grant: tokens as wallet grants, an LP by its pair", () => {
    const rows = mapSandboxActivityRows([
      item({ id: "g1", product: "onboarding", kind: "starterAssetGrant", marketSlug: "usdc" }),
      item({ id: "g2", product: "onboarding", kind: "starterAssetGrant", marketSlug: "usdc-gho" }),
    ])
    expect(rows.map((r) => [r.product, r.kind, r.primaryLabel])).toEqual([
      ["wallet", "grant", "USDC"],
      ["pool", "grant", "USDC / GHO"],
    ])
  })
})

// SQ14: every Sandbox action the visitor takes reaches the account panel's Recent activity and Portfolio's rail.
describe("the Sandbox engine's activity feed", () => {
  const WALLET = "0x0000000000000000000000000000000000000a11"
  const AT = Date.UTC(2026, 11, 4, 6, 0)

  function engineWith(tables: Record<string, Record<string, unknown>[]>) {
    const indexes: IndexMap = {}
    for (const [table, definition] of Object.entries(schema.tables)) {
      indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
    }
    const db = new MemoryDatabase(indexes)
    for (const [table, rows] of Object.entries(tables)) for (const row of rows) db.insertRaw(table, row)
    return new SandboxEngine(db, WALLET)
  }

  const tx = (product: string, kind: string, minutes: number, marketSlug?: string) => ({
    wallet: WALLET,
    intentId: `${product}-${kind}-${minutes}`,
    product,
    kind,
    status: "success",
    marketSlug,
    requestedAmountUsd6: "0",
    executedAmountUsd6: "0",
    amountUsd: 100,
    simulated: true,
    syntheticTxHash: `sim-${product}-${kind}-${minutes}`,
    at: AT + minutes * 60_000,
  })

  // SW3 (5 Dec): the starter history (the onboarding supplies and the notifications' starter swap) is listed too, and a
  // cooldown is read from its tranche, so the seeded cooldowns show and a visitor's shows once.
  it("lists Loop, Stake, Cooldown, Claim, Redeem and Swap, and the starter history", async () => {
    const cooldown = tx("umbrella", "startCooldown", 3, "gho")
    const engine = engineWith({
      transactions: [
        { ...tx("lend", "deposit", -60, "usdc"), intentId: "onboarding-lend-usdc" },
        tx("multiply", "multiply", 1, "eth-usdt--usdt"),
        tx("umbrella", "stake", 2, "gho"),
        cooldown,
        tx("umbrella", "claim", 4, "gho"),
        tx("swap", "swap", 6),
      ],
      // The Umbrella mirror row of the cooldown is the same action: listed once.
      sandboxActivity: [
        { wallet: WALLET, kind: "umbrella_startCooldown", amountUsd: 100, marketSlug: "gho", syntheticTxHash: cooldown.syntheticTxHash, at: cooldown.at },
      ],
      sandboxRedemptions: [{ wallet: WALLET, points: 1_000, bps: 2, startsAt: AT + 5 * 60_000, endsAt: AT + 30 * 86_400_000 }],
      umbrellaCooldownTranches: [
        {
          positionId: "p1",
          wallet: WALLET,
          marketId: "gho",
          amountUsd6: "250000000",
          startedAt: cooldown.at,
          endsAt: cooldown.at + 86_400_000,
          windowEndsAt: cooldown.at + 2 * 86_400_000,
          status: "cooling",
          createdAt: cooldown.at,
          updatedAt: cooldown.at,
        },
      ],
    })
    const items = await engine.runQuery("sandbox/transactions:getActivity", { wallet: WALLET, limit: 200 })
    const rows = mapSandboxActivityRows(items)
    expect(rows.map((row) => [row.product, row.kind, row.primaryLabel])).toEqual([
      ["swap", "swap", "Swap"],
      ["rewards", "redeem", "AVA"],
      ["lend", "claim", "GHO"],
      ["lend", "startCooldown", "GHO"],
      ["lend", "stake", "GHO"],
      ["pool", "loop", "ETH / USDT"],
      ["lend", "supply", "USDC"],
      // The starter swap is named by the token it sold, as every swap row is (2,500 USDC → 2,497.10 USDT).
      ["swap", "swap", "USDC"],
    ])
    // The cooldown is the tranche's amount, listed once though the engine logged it twice, and opens its transaction.
    expect(rows[3]).toMatchObject({ amountUsd: 250, txHash: cooldown.syntheticTxHash })
    // Every row opens a receipt (21 Dec: "Swap USDT" and the redemption did nothing when clicked).
    for (const row of rows) expect(row.txHash).not.toBe("")
    expect(rows[1]).toMatchObject({ amountUsd: 1_000 })

    const receipt = (hash: string) =>
      engine.runQuery("sandbox/transactions:getTransactionByHash", { wallet: WALLET, hash }) as Promise<Record<string, unknown> | null>
    expect(await receipt(rows[1]!.txHash)).toMatchObject({ product: "rewards", kind: "redeem", redeemPoints: 1_000, redeemBps: 2 })
    expect(await receipt(rows[7]!.txHash)).toMatchObject({
      product: "swap",
      swapInputSymbol: "USDC",
      swapOutputSymbol: "USDT",
      swapInputAmount: 2_500,
      swapOutputAmount: 2_497.1,
    })
    expect(await receipt("sim-starter-swap-0")).toBeNull()
  })

  it("opens a seeded cooldown, which no transaction started, from its tranche", async () => {
    const engine = engineWith({
      transactions: [{ ...tx("lend", "deposit", -60, "usdc"), intentId: "onboarding-lend-usdc" }],
      umbrellaCooldownTranches: [
        {
          positionId: "p1",
          wallet: WALLET,
          marketId: "gho",
          amountUsd6: "250000000",
          startedAt: AT,
          endsAt: AT + 86_400_000,
          windowEndsAt: AT + 2 * 86_400_000,
          status: "cooling",
          createdAt: AT,
          updatedAt: AT,
        },
      ],
    })
    const rows = mapSandboxActivityRows(await engine.runQuery("sandbox/transactions:getActivity", { wallet: WALLET, limit: 200 }))
    const cooldown = rows.find((row) => row.kind === "startCooldown")!
    expect(cooldown.txHash).toMatch(/^sim-cooldown-/)
    expect(
      await engine.runQuery("sandbox/transactions:getTransactionByHash", { wallet: WALLET, hash: cooldown.txHash }),
    ).toMatchObject({ product: "umbrella", kind: "startCooldown", amountUsd: 250, marketSlug: "gho" })
  })

  // Review 23 Dec: the starter Umbrella stakes had no Activity row, and their seeded cooldown (11 days back) read as
  // made before them.
  it("lists a new wallet's starter Umbrella stake, dated before its seeded cooldown", async () => {
    const DAY = 86_400_000
    const stake = { ...tx("umbrella", "stake", 0, "gho"), intentId: "seed-umbrella-gho", syntheticTxHash: "sim-umbrella-seed-gho-x" }
    const engine = engineWith({
      transactions: [stake],
      umbrellaCooldownTranches: [
        {
          positionId: "p1",
          wallet: WALLET,
          marketId: "gho",
          amountUsd6: "250000000",
          startedAt: AT - 11 * DAY,
          endsAt: AT + 9 * DAY,
          windowEndsAt: AT + 11 * DAY,
          status: "cooling",
          createdAt: AT,
          updatedAt: AT,
        },
      ],
    })
    const rows = mapSandboxActivityRows(await engine.runQuery("sandbox/transactions:getActivity", { wallet: WALLET, limit: 200 }))
    const staked = rows.find((row) => row.kind === "stake")!
    const cooldown = rows.find((row) => row.kind === "startCooldown")!
    expect(staked).toMatchObject({ txHash: stake.syntheticTxHash })
    expect(Date.parse(staked.at)).toBeLessThan(Date.parse(cooldown.at))
    const receipt = (await engine.runQuery("sandbox/transactions:getTransactionByHash", {
      wallet: WALLET,
      hash: stake.syntheticTxHash,
    })) as { at: number }
    expect(receipt.at).toBe(AT - 14 * DAY)
  })
})
