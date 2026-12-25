import { cleanup } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { formatCapacityFilled } from "../capacity-filled"

describe("CapacityFilled", () => {
  afterEach(() => {
    cleanup()
  })

  it("keeps two decimals under 1% so a lightly used market never reads as 0%", () => {
    expect(formatCapacityFilled(0.13)).toBe("0.13%")
    expect(formatCapacityFilled(0.004)).toBe("<0.01%")
    expect(formatCapacityFilled(0)).toBe("0%")
    expect(formatCapacityFilled(62.4)).toBe("62%")
  })
})
