import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { AboutCard as AboutCardData } from "@/app/lib/borrow-detail"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { AboutCard } from "../AboutCard"
import { HeroAddressChips, heroAddressChips } from "@/app/components/detail-page/hero-address-chips"

afterEach(cleanup)

const TOKEN = "0xE84C000000000000000000000000000000002938"
const VAULT = "0x0E12000000000000000000000000000000004020"
const RISK_MANAGER = "0x739C00000000000000000000000000000000E2C5"
const ORACLE = "0xAAFF000000000000000000000000000000000001"
const explorer = (address: string) => `https://etherscan.io/address/${address}`

/** A pool's contract rows, as services/convex or the Sandbox snapshot gives them. */
const about: AboutCardData = {
  description: "crvUSD / USDC liquidity on Uniswap can be pledged as collateral on Avana.",
  history: [],
  stats: [
    { label: "Token Contract Address", value: "0xE84C...2938", address: TOKEN, href: explorer(TOKEN) },
    { label: "Vault Contract Address", value: "0x0E12...4020", address: VAULT, href: explorer(VAULT) },
    { label: "Risk Manager Address", value: "0x739C...E2C5", address: RISK_MANAGER, href: explorer(RISK_MANAGER) },
    { label: "Oracle Router Address", value: "0xAAFF...0001", address: ORACLE },
    { label: "Deployed On", value: "October 7, 2024" },
  ],
}

it("D6: About shows its text alone; the addresses moved to the header", () => {
  const { container, queryByTestId } = render(<AboutCard about={about} title="About crvUSD / USDC" compact plain />)
  expect(queryByTestId("about-link-chips")).toBeNull()
  expect(container.textContent).not.toMatch(/0x[0-9a-fA-F]{4}/)
})

it("D6: the header names each contract with a short label, linked on the explorer, the full address in its tooltip", () => {
  expect(heroAddressChips(about.stats)).toEqual([
    { label: "Contract", address: TOKEN, href: explorer(TOKEN) },
    { label: "Vault", address: VAULT, href: explorer(VAULT) },
    { label: "Risk manager", address: RISK_MANAGER, href: explorer(RISK_MANAGER) },
    { label: "Oracle", address: ORACLE, href: null },
  ])
  const { getAllByTestId, getByRole } = render(<HeroAddressChips rows={about.stats} />)
  const chips = getAllByTestId("hero-address-chip")
  expect(chips.map((chip) => chip.textContent?.trim())).toEqual(["Contract", "Vault", "Risk manager", "Oracle"])
  expect(chips[0]).toHaveAttribute("title", TOKEN)
  expect(chips.map((chip) => chip.textContent ?? "").join(" ")).not.toMatch(/0x/)
  expect(getByRole("link", { name: `View on explorer Vault ${VAULT}` })).toHaveAttribute("href", explorer(VAULT))
  // Without an explorer (Anvil, or a row with no link) the chip copies the address instead.
  expect(getByRole("button", { name: `Copy address Oracle ${ORACLE}` })).toBeInTheDocument()
  expect(getAllByTestId("hero-address-copy")).toHaveLength(4)
})

it("D6: the Sandbox names no oracle contract, since its oracle is simulated", () => {
  expect(heroAddressChips(about.stats, { sandbox: true }).map((chip) => chip.label)).toEqual(["Contract", "Vault", "Risk manager"])
})
