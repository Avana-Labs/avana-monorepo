import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { UmbrellaContext, type UmbrellaEntry, type UmbrellaSession } from "@/app/lib/umbrella/session"
import { UmbrellaHero } from "../UmbrellaHero"
import { UmbrellaPositions } from "../UmbrellaPositions"

vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useDisplayPreferences: () => ({ showDollarAmounts: true }),
}))
vi.mock("@/app/components/how-it-works", () => ({ HowItWorks: () => null }))
vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))

afterEach(() => {
  cleanup()
  setActiveLocale("EN")
})

const WALLET = "0x00000000000000000000000000000000000000aa"
const GHO = "0x0000000000000000000000000000000000000001"

// 5,000 GHO staked at $0.9992: the wallet a French viewer saw as "5,000 GHO" beside "$4 996" (run 9).
const staked: UmbrellaEntry = {
  id: "umbrella-gho",
  deployments: [{ chainId: 11155111, asset: GHO }],
  wallet: WALLET,
  marketError: false,
  walletError: false,
  market: { symbol: "GHO", assetName: "GHO", decimals: 18, priceUsd8: 99_920_000n, active: true, rewardApr: 5 },
  position: {
    balance: 0n,
    shares: 5_000n * 10n ** 18n,
    maxDeposit: 0n,
    maxWithdraw: 0n,
    staked: 5_000n * 10n ** 18n,
    cooldownAssets: 0n,
    idle: 0n,
    cooldown: { amount: 0n, endOfCooldown: 0, withdrawalWindow: 0 },
    chainTime: 1_000n,
    rewards: [],
  },
} as unknown as UmbrellaEntry

/** French groups thousands with a no-break space; the assertions read it as a plain one. */
const plain = (text: string | null | undefined) => (text ?? "").replace(/[\u202f\u00a0]/g, " ")

function umbrellaText() {
  const value = { account: WALLET, loaded: true, entries: [staked], busy: false } as unknown as UmbrellaSession
  render(
    <TransactAccessContext.Provider value="ready">
      <UmbrellaContext.Provider value={value}>
        <UmbrellaHero />
        <UmbrellaPositions onSelectMarket={() => undefined} onAction={() => undefined} />
      </UmbrellaContext.Provider>
    </TransactAccessContext.Provider>,
  )
  return {
    hero: plain(screen.getByRole("region", { name: "Umbrella portfolio summary" }).textContent),
    positions: plain(screen.getByRole("region", { name: "Umbrella positions" }).textContent),
  }
}

describe("Umbrella figures follow the viewer's language", () => {
  it("writes the stake and its dollars the English way for an English viewer", () => {
    const { hero, positions } = umbrellaText()
    expect(positions).toContain("5,000.00 GHO")
    expect(positions).toContain("$4,996.00")
    expect(hero).toContain("$4,996.00")
  })

  it("writes both the French way for a French viewer, never one of each", () => {
    setActiveLocale("FR")
    const { hero, positions } = umbrellaText()
    expect(positions).toContain("5 000,00 GHO")
    expect(positions).toContain("$4 996,00")
    expect(hero).toContain("$4 996,00")
    expect(positions).not.toContain("5,000")
    expect(positions).not.toContain("$4,996")
  })
})
