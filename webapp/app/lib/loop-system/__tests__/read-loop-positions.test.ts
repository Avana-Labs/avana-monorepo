import { describe, expect, it } from "vitest"
import { ContractFunctionExecutionError, ContractFunctionRevertedError, maxUint256, type Abi, type Address, type Hex } from "viem"
import { lpVaultAbi } from "@avana/protocol/abis"
import { loopPositionId, readLoopPositions } from "@/app/lib/loop-system/chain"
import type { ChainBorrowRefs } from "@/app/lib/borrow-system/chain-refs"
import type { LoopMarket } from "@/app/lib/loop-system/types"

const WALLET = "0x00000000000000000000000000000000000000aa"
const VAULT = "0x00000000000000000000000000000000000000f1"
const SPOKE = "0x00000000000000000000000000000000000000f2"
const PROXY = "0x00000000000000000000000000000000000000f3"
const POOL = `0x${"11".repeat(32)}` as Hex
/** NFT 43315, removed at 4:23 PM and looped again at 4:26 PM on 21 Dec: the index still listed it as released. */
const KEY = `0x${43_315n.toString(16).padStart(64, "0")}` as Hex

const refs = {
  wallet: WALLET,
  adapters: [{ chainId: 1, integrationId: 3, aaveAdapter: "0xad", lpVault: VAULT, riskModule: VAULT }],
  accounts: [{ chainId: 1, integrationId: 3, marketId: "103", spoke: SPOKE, proxy: PROXY, poolSlug: "pool" }],
  debtReserves: [{ chainId: 1, spoke: SPOKE, reserveId: "2", asset: "0xc1", assetSlug: "usdc", decimals: 6, priceUsd8: "100000000" }],
} as unknown as ChainBorrowRefs
const market = {
  id: "pool--usdc",
  chainId: 1,
  marketId: "103",
  integrationId: 3,
  poolSlug: "pool",
  poolId: POOL,
  debt: { symbol: "USDC", decimals: 6, reserveId: "2", borrowApy: 0.05 },
  bands: [{ marketId: "103", integrationId: 3, tickLower: -100, tickUpper: 100, collateralFactor: 0.9, maxLeverage: 7, swapFeeApr: 0.08 }],
  collateralFactor: 0.9,
} as unknown as LoopMarket

const answers: Record<string, unknown> = {
  getUserAccountData: {
    totalCollateralValue: 3_959_000_000n * 10n ** 20n,
    totalDebtValueRay: 1_979_000_000n * 10n ** 20n * 10n ** 27n,
    healthFactor: 18n * 10n ** 17n,
    avgCollateralFactor: 0n,
  },
  getUserTotalDebt: 1_979_000_000n,
  positionsOf: [KEY],
  getPosition: { account: PROXY, marketId: 103n, liquidity: 1_000n, credit: 1n },
  positionInfo: [POOL, -100, 100, 1_000n],
}
const read = (fail?: Error) =>
  readLoopPositions(
    {
      refs: () => refs,
      chain: () => ({
        readContract: async ({ functionName }) => {
          if (fail) throw fail
          return answers[functionName]
        },
      }),
    },
    WALLET,
    [market],
  )

describe("the wallet's open loops, from the chain alone (S7-116)", () => {
  it("lists a loop on an LP that was removed and pledged again, whatever the index still says", async () => {
    const [position] = await read()
    expect(position).toMatchObject({ id: loopPositionId(1, "103", KEY), healthFactor: 1.8, debtReserveIds: ["2"] })
    expect(position!.leverage).toBeCloseTo(2, 1)
  })

  it("fails as a whole when the network fails, so the page keeps the loops it shows", async () => {
    await expect(read(new Error("Too many requests"))).rejects.toThrow("Too many requests")
  })

  it("leaves out a market whose contract refuses the read", async () => {
    const abi = lpVaultAbi as Abi
    const refused = new ContractFunctionExecutionError(
      new ContractFunctionRevertedError({ abi, functionName: "positionsOf", message: "execution reverted" }),
      { abi, functionName: "positionsOf", args: [WALLET], contractAddress: VAULT as Address },
    )
    expect(await read(refused)).toEqual([])
  })
})
