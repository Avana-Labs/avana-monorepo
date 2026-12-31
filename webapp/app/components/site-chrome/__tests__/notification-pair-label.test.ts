import { describe, expect, it } from "vitest"
import { iconRowOf, pairLabel, type DigestItem } from "../notification-digest"

describe("notification position names", () => {
  it("names a vault share symbol by its pair", () => {
    expect(pairLabel("avuni-v2-USDC-GHO-F")).toBe("USDC / GHO")
    expect(pairLabel("avuni-USDC-USDT-100-C")).toBe("USDC / USDT")
    expect(pairLabel("avuni-v4-cbBTC-WBTC-500-C")).toBe("cbBTC / WBTC")
  })

  it("keeps slash pairs and other subjects as before", () => {
    expect(pairLabel("ETH/GHO")).toBe("WETH / GHO")
    expect(pairLabel("USDC / USDT")).toBe("USDC / USDT")
    expect(pairLabel("Borrow")).toBe("Borrow")
  })

  it("gives the icon both tokens of a vault share symbol", () => {
    const item = { id: "position:x", kind: "position", urgency: 10, subject: "avuni-v2-USDC-GHO-F", href: "/borrow", at: 0 } as DigestItem
    expect(iconRowOf(item).body).toBe("USDC / GHO")
  })
})
