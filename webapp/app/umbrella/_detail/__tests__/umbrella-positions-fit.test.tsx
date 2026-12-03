import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { UmbrellaContext, type UmbrellaEntry, type UmbrellaSession } from "@/app/lib/umbrella/session"
import { POSITION_COLUMN_MIN_PX, POSITIONS_TABLE_MIN_PX, UmbrellaPositions } from "../UmbrellaPositions"

vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))

afterEach(cleanup)

const WALLET = "0x00000000000000000000000000000000000000aa"
const GHO = "0x0000000000000000000000000000000000000001"
const units = (tokens: number) => BigInt(tokens) * 10n ** 18n

const entry = {
  id: "umbrella-gho",
  deployments: [{ chainId: 11155111, asset: GHO }],
  wallet: WALLET,
  marketError: false,
  walletError: false,
  market: { symbol: "GHO", assetName: "Aave GHO", decimals: 18, priceUsd8: 100_000_000n, active: true, rewardApr: 5 },
  position: {
    balance: units(10),
    shares: units(4),
    maxDeposit: units(1_000),
    maxWithdraw: units(4),
    staked: units(4),
    cooldownAssets: 0n,
    idle: 0n,
    cooldown: { amount: 0n, endOfCooldown: 0, withdrawalWindow: 0 },
    chainTime: 1_000n,
    rewards: [{ token: GHO, amount: units(2), decimals: 18, symbol: "GHO" }],
  },
} as unknown as UmbrellaEntry

function renderPositions() {
  const session = { account: WALLET, loaded: true, entries: [entry], busy: false } as unknown as UmbrellaSession
  render(
    <TransactAccessContext.Provider value="ready">
      <UmbrellaContext.Provider value={session}>
        <UmbrellaPositions onSelectMarket={() => undefined} onAction={() => undefined} />
      </UmbrellaContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const section = screen.getByRole("region", { name: "Umbrella positions" })
  return { section, table: screen.getByRole("table"), tableView: section.children[1], cardsView: section.children[2] }
}

const workspace = readFileSync(resolve(__dirname, "../../umbrella-workspace.tsx"), "utf8")

/**
 * The positions section's width at a viewport, from the workspace's layout: 16px gutters (12px on phones) by a 17px
 * scroll gutter, inside 1120px, and from lg the action card's 360px column and the 80px gap beside the main column.
 */
function sectionPx(viewport: number) {
  const content = Math.min(viewport - 17 - (viewport >= 640 ? 32 : 24), 1120)
  return viewport >= 1024 ? content - 360 - 80 : content
}

// M36 (3 Dec 2026): from 1024px to about 1130px the main column beside the action card was narrower than the table's
// 640px, and its surface cut the Claim column. The table now shows only where its section holds it whole; narrower,
// the phone cards show.
describe("Umbrella positions at every width", () => {
  it("lays the columns out as shares of the table that add up to it, each whole at the narrowest width", () => {
    expect(POSITIONS_TABLE_MIN_PX).toBe(POSITION_COLUMN_MIN_PX.reduce((sum, px) => sum + px, 0))
    const { table } = renderPositions()
    expect(table.className.split(/\s+/)).toContain(`min-w-[${POSITIONS_TABLE_MIN_PX}px]`)
    const shares = Array.from(table.querySelectorAll("col")).map((col) => parseFloat(col.style.width))
    expect(shares).toHaveLength(POSITION_COLUMN_MIN_PX.length)
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 1)
    shares.forEach((share, index) => {
      expect((share / 100) * POSITIONS_TABLE_MIN_PX).toBeGreaterThanOrEqual((POSITION_COLUMN_MIN_PX[index] ?? 0) - 0.05)
    })
  })

  it("shows the table from that width of its section up and the phone cards below it, by a container query", () => {
    const { section, tableView, cardsView } = renderPositions()
    const query = `[@container_(min-width:${POSITIONS_TABLE_MIN_PX}px)]`
    expect(section.className.split(/\s+/)).toContain("[container-type:inline-size]")
    expect(tableView?.className.split(/\s+/)).toEqual(expect.arrayContaining(["hidden", `${query}:block`]))
    expect(cardsView?.className.split(/\s+/)).toContain(`${query}:hidden`)
    expect(tableView?.querySelector("table")).not.toBeNull()
    expect(cardsView?.querySelector("table")).toBeNull()
  })

  it("draws the table whole at 1280, 1440 and 768, and the cards at 1024, 1100 and 390", () => {
    for (const layout of ["lg:grid-cols-[minmax(0,1fr)_360px]", "lg:gap-x-20", "max-w-[1120px]", "sm:px-4"]) {
      expect(workspace).toContain(layout)
    }
    const view = (viewport: number) => (sectionPx(viewport) >= POSITIONS_TABLE_MIN_PX ? "table" : "cards")
    expect([1024, 1100, 1280, 1440, 768, 390].map(view)).toEqual(["cards", "cards", "table", "table", "table", "cards"])
    // The main column beside the action card holds the table from 1163px (1146px without a scroll gutter).
    expect(sectionPx(1162)).toBeLessThan(POSITIONS_TABLE_MIN_PX)
    expect(sectionPx(1163)).toBeGreaterThanOrEqual(POSITIONS_TABLE_MIN_PX)
  })
})
