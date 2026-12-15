import { formatUnits as viemFormat, parseUnits as viemParse, zeroAddress as viemZero } from "viem"
import { describe, expect, it } from "vitest"
import { formatUnits, parseUnits, zeroAddress } from "../units"

describe("local unit helpers match viem", () => {
  it("formats the same", () => {
    for (const [value, decimals] of [
      [0n, 18], [1n, 18], [-1n, 6], [1_000_000n, 6], [123_456_789n, 3], [10n ** 30n + 7n, 18], [-5_000n, 0], [42n, 0],
    ] as const)
      expect(formatUnits(value, decimals)).toBe(viemFormat(value, decimals))
  })

  it("parses and rounds the same", () => {
    for (const [value, decimals] of [
      ["0", 18], ["1", 6], ["1.5", 0], ["2.4", 0], ["-1.5", 0], ["0.1234565", 6], ["9.9999995", 6], ["-0.0000005", 6],
      [".5", 2], ["123.", 4], ["1.000000", 6], ["99999.999", 2],
    ] as const)
      expect(parseUnits(value, decimals)).toBe(viemParse(value, decimals))
  })

  it("rejects what viem rejects", () => {
    for (const value of ["", ".", "-", "1.2.3", "abc"]) expect(() => parseUnits(value, 6)).toThrow()
    expect(() => formatUnits(1n, -1)).toThrow()
  })

  it("keeps the zero address", () => expect(zeroAddress).toBe(viemZero))
})
