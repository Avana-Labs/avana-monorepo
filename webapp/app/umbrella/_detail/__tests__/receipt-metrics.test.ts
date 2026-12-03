import { describe, expect, it } from "vitest"
import { umbrellaReceiptMetrics } from "../receipt-metrics"

const GHO = "0x0000000000000000000000000000000000000001" as const
const OTHER = "0x0000000000000000000000000000000000000002" as const
const base = { asset: GHO, symbol: "GHO", decimals: 18, feeBps: 10, claimed: [] }

// AN-15: anvil's Claim receipt had no amount and the Unstake receipt no net received.
describe("Umbrella receipt metrics", () => {
  it("names what a claim took and what reached the wallet after the fee", () => {
    const rows = umbrellaReceiptMetrics({
      ...base,
      action: "claim",
      amount: 0n,
      claimed: [
        { token: GHO, amount: 5_253_755_795_871_267_813n, decimals: 18 },
        { token: OTHER, amount: 10n ** 18n, decimals: 18 },
      ],
    })
    expect(rows.map((row) => row.label)).toEqual(["Claim total", "Wallet received"])
    expect(rows[0]?.value).toMatch(/^5\.25\d* GHO$/)
    expect(rows[1]?.value).toMatch(/^5\.248\d* GHO$/)
  })

  it("states an unstake's net received", () => {
    const rows = umbrellaReceiptMetrics({ ...base, action: "unstake", amount: 1_000n * 10n ** 18n })
    expect(rows).toEqual([{ id: "wallet-received", label: "Wallet received", value: expect.stringMatching(/^999 GHO$/) }])
  })

  it("adds nothing to a stake or a cooldown", () => {
    expect(umbrellaReceiptMetrics({ ...base, action: "stake", amount: 10n ** 18n })).toEqual([])
    expect(umbrellaReceiptMetrics({ ...base, action: "cooldown", amount: 10n ** 18n })).toEqual([])
  })
})
