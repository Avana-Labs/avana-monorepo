import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { AboutCard as AboutCardData } from "@/app/lib/borrow-detail"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => mode.current,
}))

const mode = vi.hoisted(() => ({ current: "ethereum-sepolia" as string }))

import { AboutCard } from "../AboutCard"
import { shortAddress } from "@/app/lib/short-address"

afterEach(() => {
  cleanup()
  mode.current = "ethereum-sepolia"
})

const TOKEN = "0xE84C000000000000000000000000000000002938"
const VAULT = "0x0E12000000000000000000000000000000004020"
const STAKING = "0xA01E00000000000000000000000000000000A736"
const RISK_MANAGER = "0x739C00000000000000000000000000000000E2C5"
const explorer = (address: string) => `https://etherscan.io/address/${address}`

/** A pool's About block (3 Dec 2026): the token, its explorer, then the market's contracts. */
const about: AboutCardData = {
  description: "crvUSD / USDC liquidity on Uniswap can be pledged as collateral on Avana.",
  history: [],
  stats: [
    { label: "Token Contract Address", value: "0xE84C...2938", address: TOKEN, href: explorer(TOKEN) },
    { label: "Vault Contract Address", value: "0x0E12...4020", address: VAULT, href: explorer(VAULT) },
    { label: "Staking Contract Address", value: "0xA01E...A736", address: STAKING, href: explorer(STAKING) },
    { label: "Risk Manager Address", value: "0x739C...E2C5", address: RISK_MANAGER, href: explorer(RISK_MANAGER) },
  ],
}

it("M5: wraps the About link chips onto more lines, each chip whole with its full short address", () => {
  const { getByTestId } = render(<AboutCard about={about} title="About crvUSD / USDC" compact plain />)
  const row = getByTestId("about-link-chips")
  // QA, 3 Dec 2026: at 390px the row scrolled sideways and cut the third chip ("Vault 0x0E…") at the screen's edge.
  expect(row.className.split(" ")).toEqual(expect.arrayContaining(["flex", "flex-wrap"]))
  expect(row.className).not.toMatch(/overflow-x-auto|flex-nowrap/)

  // The token's address, the explorer, then two contracts: four chips at most, in that order.
  const chips = Array.from(row.children)
  expect(chips.map((chip) => chip.textContent?.replace(/\s+/g, " ").trim())).toEqual([
    // T15: every address in one form, checksum case and one "…" ("0xe84c…2938").
    shortAddress(TOKEN),
    "Etherscan",
    `Vault${shortAddress(VAULT)}`,
    `Staking${shortAddress(STAKING)}`,
  ])
  // A chip never shrinks or breaks: a row too narrow for the next chip starts a new line instead.
  for (const chip of chips) expect(chip.className.split(" ")).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap"]))
})

it("QA 22 Dec (F16): a Sandbox page links no explorer, its contracts being simulated", () => {
  mode.current = "sandbox"
  const { getByTestId, queryByTestId } = render(<AboutCard about={about} title="About crvUSD / USDC" compact plain />)
  const row = getByTestId("about-link-chips")
  expect(queryByTestId("about-explorer-chip")).toBeNull()
  expect(row.querySelector("a[href*='etherscan']")).toBeNull()
  // The addresses stay, to copy.
  expect(row.textContent).toContain(shortAddress(TOKEN))
})
