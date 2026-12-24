import { describe, expect, it } from "vitest"
import { parseUmbrellaDeployments, umbrellaRewardApy } from "../umbrella-chain-markets"

const address = (digit: string) => `0x${digit.repeat(40)}`

const record = {
  chainId: 11155111,
  version: "1",
  umbrella: address("1"),
  rewardsController: address("2"),
  stakeToken: address("3"),
  tokenizationSpoke: address("4"),
  hub: address("5"),
  asset: address("6"),
  assetId: 0,
  spoke: address("7"),
  riskModule: address("8"),
  debtReserveId: 2,
  offsetWallet: address("9"),
}

// Hot markets and Ask AI quoted the plain yearly rate where the Umbrella page quotes the compounded one.
describe("umbrellaRewardApy", () => {
  it("compounds the year's emissions over the stake, as the Umbrella page does", () => {
    expect(umbrellaRewardApy(50n, 1_000n)).toBeCloseTo(5.127, 3)
    expect(umbrellaRewardApy(null, 1_000n)).toBeNull()
    expect(umbrellaRewardApy(50n, 0n)).toBeNull()
  })
})

// R9: the list pages read Umbrella's records without the Umbrella page's zod schema.
describe("parseUmbrellaDeployments", () => {
  it("keeps well-formed records, one or many", () => {
    expect(parseUmbrellaDeployments(JSON.stringify([record]))).toHaveLength(1)
    expect(parseUmbrellaDeployments(JSON.stringify(record))).toHaveLength(1)
  })

  it("skips a record with a bad address or id, and reads nothing from bad JSON", () => {
    expect(parseUmbrellaDeployments(JSON.stringify([{ ...record, hub: "0x12" }]))).toEqual([])
    expect(parseUmbrellaDeployments(JSON.stringify([{ ...record, umbrella: `0x${"0".repeat(40)}` }]))).toEqual([])
    expect(parseUmbrellaDeployments(JSON.stringify([{ ...record, chainId: 0 }]))).toEqual([])
    expect(parseUmbrellaDeployments("not json")).toEqual([])
  })
})
