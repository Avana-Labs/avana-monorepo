import { describe, expect, it } from "vitest"
import { walletAvatarPixels } from "../wallet-control-shared"

const key = (address: string) => JSON.stringify(walletAvatarPixels(address))

describe("walletAvatarPixels", () => {
  it("draws the same figure for one wallet, whatever the case", () => {
    expect(key("0x0000000000000000000000000000000000000A11")).toBe(key("0x0000000000000000000000000000000000000a11"))
  })

  it("draws a different figure for nearly every wallet", () => {
    const addresses = Array.from({ length: 200 }, (_, i) => `0x${(i * 2654435761).toString(16).padStart(40, "0")}`)
    expect(new Set(addresses.map(key)).size).toBeGreaterThan(195)
  })

  it("is a mirrored 5×5 figure that always shows a shape", () => {
    for (const address of ["0x8568cd5d1a2b3c4d5e6f708192a3b4c5d6e712a0", "0x0000000000000000000000000000000000000a11"]) {
      const pixels = walletAvatarPixels(address)
      expect(pixels.length).toBeGreaterThanOrEqual(6)
      const cells = new Set(pixels.map((p) => `${p.x},${p.y}`))
      for (const p of pixels) {
        expect(p.x).toBeLessThan(5)
        expect(cells.has(`${4 - p.x},${p.y}`)).toBe(true)
      }
    }
  })

  it("has a whitish colour for the dark theme", () => {
    const [pixel] = walletAvatarPixels("0x8568cd5d1a2b3c4d5e6f708192a3b4c5d6e712a0")
    expect(pixel!.dark).not.toBe(pixel!.light)
  })
})
