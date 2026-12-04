import { describe, expect, it } from "vitest"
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

  it("leaves out failed actions and the onboarding grant", () => {
    expect(
      mapSandboxActivityRows([item({ status: "failed" }), item({ product: "onboarding", kind: "starter_grant" })]),
    ).toEqual([])
  })
})
