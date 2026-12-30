import { encodeFunctionData, parseAbi, zeroAddress, type Address, type Hex, type TypedDataDomain } from "viem"
import {
  eip712DomainOf,
  randomPermit2Nonce,
  splitSignature,
  type RouterChain,
  type RouterReads,
  type RouterWallet,
} from "./pull"
import type { CallMode } from "./atomic-batch"
import { APPROVAL_REVERTED } from "./send-messages"
import { reportWalletStep, type WalletStep } from "./wallet-steps"

/**
 * The signatures a router call carries besides its token pull, each in the EIP-712 domain of the contract that checks
 * it (contracts/design/routers.md, decision 4 and 8): the position manager's NFT permit for a pledge, the Aave V4
 * Spoke's position-manager approval for Lend, and the Umbrella RewardsController's claim permit. Each is asked for only
 * when the wallet has not already given what it grants. A wallet with a call queue (`RouterWallet.batch`) signs none
 * of the first two: the same grant is a plain call queued with the router call.
 */

/** `IAvanaBorrowRouter.NftPermit`; `manager` zero means none (the LPVault is approved). */
export type NftPermit = { manager: Address; deadline: bigint; nonce: bigint; signature: Hex }
export const NO_NFT_PERMIT: NftPermit = { manager: zeroAddress, deadline: 0n, nonce: 0n, signature: "0x" }

/** `IAvanaActionRouter.ManagerApproval`; an empty signature means the router is already approved. */
export type ManagerApproval = { nonce: bigint; deadline: bigint; signature: Hex }
export const NO_MANAGER_APPROVAL: ManagerApproval = { nonce: 0n, deadline: 0n, signature: "0x" }

/** `IAvanaRouter.TargetKind` of the NFT managers the borrow router accepts. */
const POSITION_MANAGER_V3 = 3
const POSITION_MANAGER_V4 = 4

export const ROUTER_TARGET_ABI = parseAbi(["function targetKind(address target) view returns (uint8 kind)"])
const NFT_ABI = parseAbi([
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function approve(address to, uint256 tokenId)",
  "function positions(uint256 tokenId) view returns (uint96 nonce)",
])
const SPOKE_MANAGER_ABI = parseAbi([
  "function isPositionManager(address user, address positionManager) view returns (bool)",
  "function setUserPositionManager(address positionManager, bool approve)",
  "function nonces(address owner, uint192 key) view returns (uint256)",
])
const NONCES_ABI = parseAbi(["function nonces(address owner) view returns (uint256)"])

const NFT_PERMIT_TYPES = {
  Permit: [
    { name: "spender", type: "address" },
    { name: "tokenId", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const

const lower = (value: string) => value.toLowerCase()

type NftPermitArgs = {
  chain: RouterReads
  owner: Address
  chainId: number
  router: Address
  npm: Address
  tokenId: bigint
  lpVault: Address
}

/** How a pledge's NFT reaches the LPVault: already approved, the manager's permit in `domain`, or an approval. */
async function nftPermitRoute(args: NftPermitArgs) {
  const { chain, owner, router, npm, tokenId, lpVault } = args
  const read = (functionName: string, fnArgs: readonly unknown[]) =>
    chain.readContract({ address: npm, abi: NFT_ABI, functionName, args: fnArgs })
  const [approved, forAll] = await Promise.all([
    (read("getApproved", [tokenId]) as Promise<Address>).catch(() => zeroAddress),
    (read("isApprovedForAll", [owner, lpVault]) as Promise<boolean>).catch(() => false),
  ])
  if (forAll || lower(approved) === lower(lpVault)) return { kind: "none" as const }
  const kind = Number(await chain.readContract({ address: router, abi: ROUTER_TARGET_ABI, functionName: "targetKind", args: [npm] }))
  const domain = kind === POSITION_MANAGER_V3 || kind === POSITION_MANAGER_V4 ? await eip712DomainOf(chain, npm, args.chainId) : null
  return domain ? { kind: "permit" as const, managerKind: kind, domain, read } : { kind: "approve" as const }
}

/** A Uniswap v3 position is approved in its own transaction ahead of a batch: wallet scanners flag a v3 NFT approved and pulled in one request. */
function approvesAlone(route: Awaited<ReturnType<typeof nftPermitRoute>>) {
  return route.kind === "permit" && route.managerKind === POSITION_MANAGER_V3
}

/**
 * The NFT permit of a pledge: none when the LPVault may already move the NFT; else the manager's `permit` for the
 * LPVault, signed in the manager's own domain (Uniswap v3 and Slipstream with the position's nonce, Uniswap v4 with an
 * unordered nonce). A manager the router does not list, or whose domain cannot be read, is approved for the LPVault
 * once by transaction instead. A wallet with a call queue queues that approval instead of any signature.
 */
export async function lpVaultNftPermit(args: {
  chain: RouterReads & Pick<RouterChain, "waitForReceipt">
  wallet: RouterWallet
  router: Address
  npm: Address
  tokenId: bigint
  lpVault: Address
  deadline: bigint
  onApproval?: (hash: Hex) => void
}): Promise<NftPermit> {
  const { chain, wallet, npm, tokenId, lpVault, deadline } = args
  const route = await nftPermitRoute({ ...args, owner: wallet.account, chainId: wallet.chainId })
  if (route.kind === "none") return NO_NFT_PERMIT
  if (wallet.batch && !approvesAlone(route)) {
    wallet.batch.queued.push({
      to: npm,
      data: encodeFunctionData({ abi: NFT_ABI, functionName: "approve", args: [lpVault, tokenId] }),
      step: { kind: "approve", token: npm, purpose: "nft" },
    })
    return NO_NFT_PERMIT
  }
  if (route.kind === "approve" || wallet.batch) {
    reportWalletStep({ kind: "approve", token: npm, purpose: "nft", phase: "waiting" })
    const hash = await wallet.sendTransaction({
      to: npm,
      data: encodeFunctionData({ abi: NFT_ABI, functionName: "approve", args: [lpVault, tokenId] }),
    })
    args.onApproval?.(hash)
    if ((await chain.waitForReceipt(hash)).status !== "success") throw new Error(APPROVAL_REVERTED)
    reportWalletStep({ kind: "approve", token: npm, purpose: "nft", phase: "done" })
    return NO_NFT_PERMIT
  }
  const v4 = route.managerKind === POSITION_MANAGER_V4
  const nonce = v4 ? randomPermit2Nonce() : BigInt((await route.read("positions", [tokenId])) as bigint)
  reportWalletStep({ kind: "signature", purpose: "nft", phase: "waiting" })
  const signature = await wallet.signTypedData({
    domain: route.domain,
    types: NFT_PERMIT_TYPES,
    primaryType: "Permit",
    message: { spender: lpVault, tokenId, nonce, deadline },
  })
  reportWalletStep({ kind: "signature", purpose: "nft", phase: "done" })
  return { manager: npm, deadline, nonce: v4 ? nonce : 0n, signature }
}

/** The wallet prompt `lpVaultNftPermit` would ask for, from the same reads: none, the NFT permit, or its approval. */
export async function planLpVaultNftPermit(args: NftPermitArgs & { calls?: CallMode | null }): Promise<WalletStep[]> {
  const route = await nftPermitRoute(args)
  if (route.kind === "none") return []
  if (args.calls && approvesAlone(route)) return [{ kind: "approve", token: args.npm, purpose: "nft", alone: true }]
  return route.kind === "approve" || args.calls ? [{ kind: "approve", token: args.npm, purpose: "nft" }] : [{ kind: "signature", purpose: "nft" }]
}

async function isSpokeManager(chain: RouterReads, owner: Address, spoke: Address, router: Address) {
  return (await chain.readContract({
    address: spoke,
    abi: SPOKE_MANAGER_ABI,
    functionName: "isPositionManager",
    args: [owner, router],
  })) as boolean
}

/**
 * The wallet prompt `spokeManagerApproval` would ask for: its signature (its `setUserPositionManager` call for a wallet
 * with a call mode), or none when the Spoke lists the router.
 */
export async function planSpokeManagerApproval(args: {
  chain: RouterReads
  owner: Address
  spoke: Address
  router: Address
  calls?: CallMode | null
}): Promise<WalletStep[]> {
  if (await isSpokeManager(args.chain, args.owner, args.spoke, args.router)) return []
  return [{ kind: args.calls ? "approve" : "signature", purpose: "manager" }]
}

/**
 * The wallet's approval of the action router as its position manager on a Lend Spoke (`setUserPositionManagersWithSig`,
 * Aave V4's keyed nonce 0), or none when the Spoke already lists the router for the wallet. A wallet with a call queue
 * signs nothing: it calls `setUserPositionManager(router, true)` itself just before the router call. In an atomic batch
 * `(router, false)` follows right after the router call, so the router keeps no standing permission; one by one, the
 * approval stays, as the signed one does, so later actions skip it.
 */
export async function spokeManagerApproval(args: {
  chain: RouterReads
  wallet: RouterWallet
  spoke: Address
  router: Address
  deadline: bigint
}): Promise<ManagerApproval> {
  const { chain, wallet, spoke, router, deadline } = args
  if (await isSpokeManager(chain, wallet.account, spoke, router)) return NO_MANAGER_APPROVAL
  if (wallet.batch) {
    const manager = (approve: boolean) => ({
      to: spoke,
      data: encodeFunctionData({ abi: SPOKE_MANAGER_ABI, functionName: "setUserPositionManager", args: [router, approve] }),
      step: { kind: "approve" as const, purpose: "manager" as const },
    })
    wallet.batch.queued.push(manager(true))
    if (wallet.batch.mode === "atomic") wallet.batch.after.push(manager(false))
    return NO_MANAGER_APPROVAL
  }
  const [nonce, domain] = await Promise.all([
    chain.readContract({ address: spoke, abi: SPOKE_MANAGER_ABI, functionName: "nonces", args: [wallet.account, 0n] }) as Promise<bigint>,
    eip712DomainOf(chain, spoke, wallet.chainId),
  ])
  reportWalletStep({ kind: "signature", purpose: "manager", phase: "waiting" })
  const signature = await wallet.signTypedData({
    domain: domain ?? { name: "Spoke", version: "1", chainId: wallet.chainId, verifyingContract: spoke },
    types: {
      SetUserPositionManagers: [
        { name: "onBehalfOf", type: "address" },
        { name: "updates", type: "PositionManagerUpdate[]" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
      PositionManagerUpdate: [
        { name: "positionManager", type: "address" },
        { name: "approve", type: "bool" },
      ],
    },
    primaryType: "SetUserPositionManagers",
    message: { onBehalfOf: wallet.account, updates: [{ positionManager: router, approve: true }], nonce, deadline },
  })
  reportWalletStep({ kind: "signature", purpose: "manager", phase: "done" })
  return { nonce, deadline, signature }
}

/**
 * The wallet's `claimAllRewardsPermit` signature for the Umbrella RewardsController, with the action router as caller
 * and receiver, so the router can pay each reward's fee and forward the rest.
 */
export async function umbrellaClaimPermit(args: {
  chain: RouterReads
  wallet: RouterWallet
  rewardsController: Address
  stakeToken: Address
  router: Address
  deadline: bigint
}): Promise<{ v: number; r: Hex; s: Hex }> {
  const { chain, wallet, rewardsController, stakeToken, router, deadline } = args
  const [nonce, domain] = await Promise.all([
    chain.readContract({ address: rewardsController, abi: NONCES_ABI, functionName: "nonces", args: [wallet.account] }) as Promise<bigint>,
    eip712DomainOf(chain, rewardsController, wallet.chainId),
  ])
  const fallback: TypedDataDomain = { name: "RewardsDistributor", version: "1", chainId: wallet.chainId, verifyingContract: rewardsController }
  const signature = await wallet.signTypedData({
    domain: domain ?? fallback,
    types: {
      ClaimAllRewards: [
        { name: "asset", type: "address" },
        { name: "user", type: "address" },
        { name: "receiver", type: "address" },
        { name: "caller", type: "address" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "ClaimAllRewards",
    message: { asset: stakeToken, user: wallet.account, receiver: router, caller: router, nonce, deadline },
  })
  return splitSignature(signature)
}
