import { describe, expect, it } from "vitest"
import {
  AVANA_VENUE_LOGO_SRC,
  DARK_TINT_ALPHA,
  IDENTITY_TONES,
  identityToneStyle,
  isFeeTierLabel,
  LIGHT_TINT_ALPHA,
  networkToneId,
  venueIdentity,
  type IdentityTone,
} from "@/app/lib/detail-page/identity-tones"

/** The page behind the identity row (globals.css `--background`): white, and #121212 in the dark theme. */
const LIGHT_PAGE = [255, 255, 255] as const
const DARK_PAGE = [18, 18, 18] as const

const rgb = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255] as const
}
const over = (color: readonly number[], alpha: number, page: readonly number[]) =>
  color.map((channel, index) => channel * alpha + page[index]! * (1 - alpha))
const luminance = (color: readonly number[]) => {
  const [r, g, b] = color.map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
/** WCAG 2 contrast ratio. */
const contrast = (a: readonly number[], b: readonly number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe("identity chip colours", () => {
  it.each(Object.entries(IDENTITY_TONES) as [string, IdentityTone][])(
    "%s reads at WCAG AA on its tint in both themes",
    (_, tone) => {
      const light = over(rgb(tone.tint), LIGHT_TINT_ALPHA, LIGHT_PAGE)
      const dark = over(rgb(tone.darkTint ?? tone.tint), DARK_TINT_ALPHA, DARK_PAGE)
      expect(contrast(rgb(tone.text), light)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(rgb(tone.darkText), dark)).toBeGreaterThanOrEqual(4.5)
    },
  )

  it("tints about 10% in the light theme and 18% in the dark one", () => {
    expect(identityToneStyle("ethereum")).toEqual({
      "--identity-tint": "rgba(98, 126, 234, 0.1)",
      "--identity-tint-dark": "rgba(98, 126, 234, 0.18)",
      "--identity-text": "#4A60B2",
      "--identity-text-dark": "#7B93ED",
    })
  })

  it("colours the network: the Sandbox cyan, Ethereum indigo, Base blue, Solana purple", () => {
    expect(networkToneId("sandbox", "Base")).toBe("sandbox")
    expect(networkToneId("ethereum-sepolia", "Ethereum")).toBe("ethereum")
    expect(networkToneId("anvil", "Ethereum")).toBe("ethereum")
    expect(networkToneId("base-sepolia", "Base")).toBe("base")
    expect(networkToneId(null, "Solana")).toBe("solana")
    expect(networkToneId(null, "Base")).toBe("base")
    expect(networkToneId(null, "")).toBe("neutral")
  })
})

describe("venue chips", () => {
  it.each([
    ["Uniswap v3 Stable", "uniswap", "/asset-icons/w128/uni.webp?v=5", "Uniswap", "v3 Stable"],
    ["Uniswap v4", "uniswap", "/asset-icons/w128/uni.webp?v=5", "Uniswap", "v4"],
    ["Aerodrome Slipstream", "aerodrome", "/asset-icons/w128/aero.webp?v=5", "Aerodrome", "Slipstream"],
    ["Balancer Stable", "balancer", "/asset-icons/w128/bal.webp?v=5", "Balancer", "Stable"],
    ["Curve Stable", "curve", "/asset-icons/w128/crv.webp?v=5", "Curve", "Stable"],
    ["Orca Whirlpools", "orca", "/asset-icons/w128/orca.webp?v=5", "Orca", "Whirlpools"],
    ["Raydium CLMM", "raydium", "/asset-icons/w128/raydium.webp?v=5", "Raydium", "CLMM"],
    ["Meteora DLMM", "meteora", "/asset-icons/w128/meteora.webp?v=5", "Meteora", "DLMM"],
    ["Avana Earn", "avana", AVANA_VENUE_LOGO_SRC, "Avana", "Earn"],
  ])("%s: the logo, its colour, then the rest of the name", (label, tone, logoSrc, lead, text) => {
    expect(venueIdentity(label)).toEqual({ tone, logoSrc, lead, text })
  })

  it("keeps a name its logo does not start (a lone brand, the Sandbox's Loop) whole", () => {
    expect(venueIdentity("Orca")).toEqual({ tone: "orca", logoSrc: "/asset-icons/w128/orca.webp?v=5", lead: null, text: "Orca" })
    expect(venueIdentity("Sandbox Loop")).toEqual({
      tone: "avana",
      logoSrc: AVANA_VENUE_LOGO_SRC,
      lead: null,
      text: "Sandbox Loop",
    })
  })

  it("tells a fee tier from a venue", () => {
    expect(isFeeTierLabel("0.05%")).toBe(true)
    expect(isFeeTierLabel("0.30%")).toBe(true)
    expect(isFeeTierLabel("Uniswap v3 Stable")).toBe(false)
  })
})
