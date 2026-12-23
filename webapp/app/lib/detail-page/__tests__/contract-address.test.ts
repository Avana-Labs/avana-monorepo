import { describe, expect, it } from "vitest"
import { addressFromExplorerUrl, isSafeHeroLink } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import {
  isBase58Address,
  isEvmAddress,
  shortContractAddress,
  solscanAccountAddress,
} from "@/app/lib/detail-page/contract-address"
import { heroContractFromRows } from "@/app/lib/detail-page/hero-contract"

// The USDC mint on Solana: a real 44-character base58 public key.
const solana = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
const evm = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640"

describe("contract addresses", () => {
  it("tells EVM and base58 addresses apart", () => {
    expect(isEvmAddress(evm)).toBe(true)
    expect(isBase58Address(evm)).toBe(false)
    expect(isBase58Address(solana)).toBe(true)
    expect(isEvmAddress(solana)).toBe(false)
    // 0, O, I and l are not in the base58 alphabet; too short is not an address.
    expect(isBase58Address(`${solana.slice(0, -1)}0`)).toBe(false)
    expect(isBase58Address("EPjFWdd5Auf")).toBe(false)
    expect(isBase58Address(undefined)).toBe(false)
  })

  it("reads the account from a Solscan link only", () => {
    expect(solscanAccountAddress(`https://solscan.io/account/${solana}`)).toBe(solana)
    expect(solscanAccountAddress(`https://solscan.io/account/${solana}/?cluster=devnet`)).toBe(solana)
    expect(solscanAccountAddress(`https://solscan.io/token/${solana}`)).toBeNull()
    expect(solscanAccountAddress(`https://evil.example/account/${solana}`)).toBeNull()
    expect(solscanAccountAddress("https://solscan.io/account/not-base58")).toBeNull()
  })

  it("shortens a base58 address to its first and last four, and keeps the EVM form", () => {
    expect(shortContractAddress(solana)).toBe("EPjF…Dt1v")
    expect(shortContractAddress(evm)).toBe("0x88e6…5640")
    // T15: one form for every EVM address, checksum case whatever case it came in.
    expect(shortContractAddress(evm.toLowerCase())).toBe("0x88e6…5640")
  })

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

  it("keeps the base58 address as sent and its Solscan account link", () => {
    expect(heroContractFromRows([row()], "Pool")).toEqual({
      address: solana,
      explorerHref: `https://solscan.io/account/${solana}`,
    })
  })

  it("drops a Solscan link that names another account or is not https", () => {
    const other = "So11111111111111111111111111111111111111112"
    expect(heroContractFromRows([row({ href: `https://solscan.io/account/${other}` })], "Pool")?.explorerHref).toBeNull()
    expect(heroContractFromRows([row({ href: `http://solscan.io/account/${solana}` })], "Pool")?.explorerHref).toBeNull()
  })

  it("leaves EVM rows unchanged", () => {
    expect(
      heroContractFromRows([row({ address: evm.toLowerCase(), href: `https://etherscan.io/address/${evm}` })], "Pool"),
    ).toEqual({ address: evm, explorerHref: `https://etherscan.io/address/${evm}` })
  })
})
