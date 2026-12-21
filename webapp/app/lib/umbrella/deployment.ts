import { isAddress, zeroAddress, type Address } from "viem"

/** Checked by hand, not with zod: this was the only use of it in Portfolio's and Umbrella's scripts, 103 KB for one record. */

export type UmbrellaDeployment = {
  chainId: number
  version: string
  umbrella: Address
  rewardsController: Address
  stakeToken: Address
  /** Aave V4 TokenizationSpoke of the hub asset: stakers stake its supply shares. */
  tokenizationSpoke: Address
  hub: Address
  asset: Address
  assetId: number
  spoke: Address
  riskModule: Address
  debtReserveId: number
  offsetWallet: Address
}

function deploymentOf(value: unknown): UmbrellaDeployment {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Umbrella deployment: not a record")
  const record = value as Record<string, unknown>
  const fail = (field: string): never => {
    throw new Error(`Umbrella deployment: invalid ${field}`)
  }
  const address = (field: string): Address => {
    const read = record[field]
    return typeof read === "string" && isAddress(read) && read !== zeroAddress ? read : fail(field)
  }
  const id = (field: string, min = 0): number => {
    const read = record[field]
    return typeof read === "number" && Number.isSafeInteger(read) && read >= min ? read : fail(field)
  }
  const { version } = record
  return {
    chainId: id("chainId", 1),
    version: typeof version === "string" && version.length > 0 ? version : fail("version"),
    umbrella: address("umbrella"),
    rewardsController: address("rewardsController"),
    stakeToken: address("stakeToken"),
    tokenizationSpoke: address("tokenizationSpoke"),
    hub: address("hub"),
    asset: address("asset"),
    assetId: id("assetId"),
    spoke: address("spoke"),
    riskModule: address("riskModule"),
    debtReserveId: id("debtReserveId"),
    offsetWallet: address("offsetWallet"),
  }
}

/** Reads the public deployment records produced by the Umbrella deployment script. */
export function umbrellaDeployments(raw: string): UmbrellaDeployment[] {
  const parsed: unknown = JSON.parse(raw)
  return (Array.isArray(parsed) ? parsed : [parsed]).map(deploymentOf)
}
