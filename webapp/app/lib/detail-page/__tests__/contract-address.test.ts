import { describe, expect, it } from "vitest"
import { addressFromExplorerUrl, isSafeHeroLink } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import { heroContractFromRows } from "@/app/lib/detail-page/hero-contract"

// The USDC mint on Solana: a real 44-character base58 public key.
const solana = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
const evm = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640"

describe("contract addresses", () => {
  it("finds the address in EVM and Solscan explorer links", () => {
    expect(addressFromExplorerUrl(`https://etherscan.io/address/${evm}`)).toBe(evm)
    expect(addressFromExplorerUrl(`https://solscan.io/account/${solana}`)).toBe(solana)
    expect(addressFromExplorerUrl("https://app.uniswap.org/explore")).toBeNull()
    expect(isSafeHeroLink(`https://solscan.io/account/${solana}`)).toBe(true)
  })
})

describe("heroContractFromRows with a Solana address", () => {
  const row = (overrides: Partial<{ address: string; href: string; salt: string }> = {}) => ({
    address: solana,
    label: "EPjF…Dt1v",
    salt: "vault",
    href: `https://solscan.io/account/${solana}`,
    isSynthetic: false,
    ...overrides,
  })

  it("drops a Solscan link that names another account or is not https", () => {
    const other = "So11111111111111111111111111111111111111112"
    expect(heroContractFromRows([row({ href: `https://solscan.io/account/${other}` })], "Pool")?.explorerHref).toBeNull()
    expect(heroContractFromRows([row({ href: `http://solscan.io/account/${solana}` })], "Pool")?.explorerHref).toBeNull()
  })
})
