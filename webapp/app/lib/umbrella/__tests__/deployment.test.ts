import { zeroAddress } from "viem"
import { describe, expect, it } from "vitest"
import { umbrellaDeployments } from "../deployment"

const at = (digit: string) => `0x${digit.repeat(40)}`
const record = {
  chainId: 11155111,
  version: "1",
  umbrella: at("1"),
  rewardsController: at("2"),
  stakeToken: at("3"),
  tokenizationSpoke: at("4"),
  hub: at("5"),
  asset: at("6"),
  assetId: 0,
  spoke: at("7"),
  riskModule: at("8"),
  debtReserveId: 0,
  offsetWallet: at("9"),
}

describe("umbrellaDeployments", () => {
  it("reads one record or a list, without fields it does not know", () => {
    expect(umbrellaDeployments(JSON.stringify(record))).toEqual([record])
    expect(umbrellaDeployments(JSON.stringify([{ ...record, note: "x" }]))).toEqual([record])
    expect(umbrellaDeployments("[]")).toEqual([])
  })

  it.each([
    ["chainId", 0],
    ["chainId", "11155111"],
    ["version", ""],
    ["umbrella", zeroAddress],
    ["stakeToken", "0x123"],
    // A mixed-case address whose checksum is wrong.
    ["hub", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eb49"],
    ["assetId", -1],
    ["debtReserveId", 1.5],
    ["asset", undefined],
  ])("refuses a record whose %s is %j", (field, value) => {
    expect(() => umbrellaDeployments(JSON.stringify([{ ...record, [field]: value }]))).toThrow(field)
  })

  it("refuses what is no record", () => {
    for (const raw of ["null", "3", "[[]]", "not json"]) expect(() => umbrellaDeployments(raw)).toThrow()
  })
})
