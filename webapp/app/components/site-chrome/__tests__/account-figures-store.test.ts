import { describe, expect, it } from "vitest"
import { withAccountFigures } from "../account-figures-store"
import type { Digest, DigestItem } from "../notification-digest"

const WALLET = "0x109e000000000000000000000000000000008de1"
const HREF = "/borrow/sepolia/collateral/uniswap-v2-stable/gho-usdc"

const position: DigestItem = {
  id: "position:11155111:0xspoke:0xproxy",
  kind: "position",
  urgency: 10,
  subject: "avuni-v2-USDC-GHO-F",
  href: HREF,
  at: 0,
  healthFactor: null,
  alertBelow: 1.5,
  positionKey: "11155111:0xspoke:0xproxy",
}

// The backend's daily snapshot: $94,014.73, down $2,038.35 from $96,053.08 a day ago.
const digest: Digest = {
  name: null,
  brief: { periodMs: 86_400_000, netValueUsd: 94_014.73, changeUsd: -2_038.35, earnedUsd: null, best: null, rateMoves: [] },
  needs: [],
  watch: [position],
  critical: null,
}

describe("the bell's figures", () => {
  it("state the Portfolio's net value, its change over the same day, and its pair name and health factor", () => {
    const shown = withAccountFigures(digest, WALLET, {
      wallet: WALLET.toUpperCase().replace("0X", "0x"),
      netValueUsd: 93_895.06,
      positions: [{ href: HREF, subject: "GHO / USDC", healthFactor: 7.43 }],
    })
    expect(shown.brief.netValueUsd).toBe(93_895.06)
    expect(shown.brief.changeUsd).toBeCloseTo(-2_158.02, 2)
    expect(shown.watch[0]).toMatchObject({ subject: "GHO / USDC", healthFactor: 7.43 })
  })

  it("keep the backend's figures for another wallet or before the Portfolio's are read", () => {
    expect(withAccountFigures(digest, WALLET, { wallet: "0x0000000000000000000000000000000000000001", netValueUsd: 1 })).toBe(digest)
    expect(withAccountFigures(digest, WALLET, null)).toBe(digest)
    const noPositions = withAccountFigures(digest, WALLET, { wallet: WALLET })
    expect(noPositions.brief).toEqual(digest.brief)
    expect(noPositions.watch[0]).toEqual(position)
  })
})
