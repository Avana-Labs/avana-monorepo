import { isAddress, zeroAddress, type Address } from "viem"
import { z } from "zod"

const address = z.custom<Address>((value) => typeof value === "string" && isAddress(value) && value !== zeroAddress)
const id = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

const deployment = z.object({
  chainId: id.positive(),
  version: z.string().min(1),
  umbrella: address,
  rewardsController: address,
  stakeToken: address,
  /** Aave V4 TokenizationSpoke of the hub asset: stakers stake its supply shares. */
  tokenizationSpoke: address,
  hub: address,
  asset: address,
  assetId: id,
  spoke: address,
  riskModule: address,
  debtReserveId: id,
  offsetWallet: address,
})

export type UmbrellaDeployment = z.infer<typeof deployment>

/** Reads the public deployment records produced by the Umbrella deployment script. */
export function umbrellaDeployments(raw: string): UmbrellaDeployment[] {
  const parsed: unknown = JSON.parse(raw)
  return z.array(deployment).parse(Array.isArray(parsed) ? parsed : [parsed])
}
