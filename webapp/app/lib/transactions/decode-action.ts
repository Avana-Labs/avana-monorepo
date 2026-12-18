import {
  aaveAdapterAbi,
  aaveV4SpokeAbi,
  avanaActionRouterAbi,
  avanaBorrowRouterAbi,
  flashloanRepayAbi,
  lpVaultAbi,
} from "@avana/protocol/abis"
import { parseAbi, parseEventLogs, toEventSelector, toFunctionSelector, type Abi, type AbiFunction, type Address, type Hex, type Log } from "viem"
import { LOOP_EXECUTOR_ABI } from "@/app/lib/loop-system/abi"

/**
 * Names the Avana action a mined transaction carried, from its logs, for the in-app receipt. Only logs the receipt
 * can trust are read: an Avana router's call (the transaction was sent to a router, or a router emitted `FeePaid`),
 * a CoW Protocol settlement or EthFlow order, or an Umbrella cooldown. Anything else stays a plain "transaction", so a
 * contract that copies Avana's event signatures cannot make a receipt show an Avana action.
 *
 * Pure: token symbols, decimals and market names are read afterwards (`resolve-action.ts`).
 */

export type ReceiptActionKind =
  | "deposit"
  | "withdraw"
  | "borrow"
  | "repay"
  | "pledge"
  | "add-liquidity"
  | "remove"
  | "loop"
  | "deleverage"
  | "close"
  | "swap"
  | "stake"
  | "cooldown"
  | "unstake"
  // Umbrella's reward claim (`claimRewards`); an LP fee claim (`collectFees`) has its own kind, as it has its own name.
  | "claim"
  | "collect-fees"
  | "transaction"

/** Where a token's address comes from: named in the logs, or a Spoke reserve whose underlying is read on chain. */
export type TokenSource = { token: Address } | { spoke: Address; reserveId: bigint }

export type TokenAmount = { source: TokenSource; amount: bigint }

export type ActionMarket =
  | { kind: "spoke"; spoke: Address; reserveId: bigint }
  | { kind: "lp-market"; adapter: Address; marketId: bigint }
  | { kind: "stake-token"; stakeToken: Address }
  | { kind: "venue"; name: string }

export type DecodedAction = {
  kind: ReceiptActionKind
  /** The account the action is for: the wallet that called the router, or a swap order's owner. */
  wallet: Address | null
  /** What the action moved, main amount first: a swap sells then buys; an LP moves token0 then token1. */
  amounts: TokenAmount[]
  market: ActionMarket | null
  /** Avana's front-end fee paid inside the call (`FeePaid`), per token. */
  fees: TokenAmount[]
  /** The LP position NFT a pledge or a removal moved. */
  nft: { collection: Address; tokenId: bigint } | null
  /** An EthFlow order placed on chain: it fills in a later transaction, so its buy amount is the minimum. */
  orderOnly?: boolean
}

export type ReceiptTx = { from: Address; to: Address | null; input: Hex }
export type ReceiptLog = Pick<Log, "address" | "topics" | "data">

export type TrustedContracts = {
  /** Avana's routers on the transaction's chain (`deployments.routers`). */
  routers: readonly Address[]
  /** Umbrella stake tokens whose direct `cooldown()` the receipt names; any stake token when empty. */
  stakeTokens?: readonly Address[]
}

/** CoW Protocol's settlement and production EthFlow: one address on every chain CoW serves (@cowprotocol/sdk-config). */
export const COW_SETTLEMENT: Address = "0x9008D19f58AAbD9eD0D60971565AA8510560ab41"
export const COW_ETH_FLOW: Address = "0xba3cb449bd2b4adddbc894d8697f5170800eadec"
/** The address CoW reads as the native token; an EthFlow order sells ETH. */
export const NATIVE_TOKEN: Address = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE"

const UMBRELLA_EVENTS = parseAbi([
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
  "event StakerCooldownUpdated(address indexed user, uint256 amount, uint256 endOfCooldown, uint256 unstakeWindow)",
  "event RewardClaimed(address indexed asset, address indexed reward, address indexed user, address receiver, uint256 amount)",
])

const COW_EVENTS = parseAbi([
  "struct Order { address sellToken; address buyToken; address receiver; uint256 sellAmount; uint256 buyAmount; uint32 validTo; bytes32 appData; uint256 feeAmount; bytes32 kind; bool partiallyFillable; bytes32 sellTokenBalance; bytes32 buyTokenBalance; }",
  "struct OnchainSignature { uint8 scheme; bytes data; }",
  "event Trade(address indexed owner, address sellToken, address buyToken, uint256 sellAmount, uint256 buyAmount, uint256 feeAmount, bytes orderUid)",
  "event OrderPlacement(address indexed sender, Order order, OnchainSignature signature, bytes data)",
])

const COOLDOWN_SELECTOR = toFunctionSelector("function cooldown()")
const TRANSFER_TOPIC = toEventSelector("event Transfer(address indexed from, address indexed to, uint256 value)")

/** Each router function as the receipt names it. Admin calls (`setTarget`, `removeTarget`) stay plain transactions. */
const ROUTER_KIND: Readonly<Record<string, ReceiptActionKind>> = {
  supply: "deposit",
  withdraw: "withdraw",
  stake: "stake",
  unstake: "unstake",
  claimRewards: "claim",
  pledge: "pledge",
  addLiquidity: "add-liquidity",
  withdrawCollateral: "remove",
  borrow: "borrow",
  repay: "repay",
  repayWithCollateral: "repay",
  loop: "loop",
  deleverage: "deleverage",
  close: "close",
  collectFees: "collect-fees",
}

/** Router function selector → name; `FeePaid.action` is the router call's selector (`msg.sig`). */
const ROUTER_FUNCTIONS: ReadonlyMap<string, string> = new Map(
  ([...avanaActionRouterAbi, ...avanaBorrowRouterAbi] as readonly { type: string }[])
    .filter((item) => item.type === "function")
    .map((item) => [toFunctionSelector(item as AbiFunction).toLowerCase(), (item as AbiFunction).name] as const),
)

const same = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase())

const topicAddress = (topic: Hex) => `0x${topic.slice(26)}` as Address

type Erc20Transfer = { token: Address; from: Address; to: Address; value: bigint }
type NftTransfer = { collection: Address; from: Address; to: Address; tokenId: bigint }

/** ERC-20 and ERC-721 `Transfer` logs share a signature; the ERC-721 one indexes the token id as a fourth topic. */
function transfersOf(logs: readonly ReceiptLog[]) {
  const erc20: Erc20Transfer[] = []
  const nfts: NftTransfer[] = []
  for (const log of logs) {
    const [topic0, from, to, id] = log.topics
    if (!topic0 || topic0.toLowerCase() !== TRANSFER_TOPIC || !from || !to) continue
    if (log.topics.length === 3 && log.data.length === 66) {
      erc20.push({ token: log.address, from: topicAddress(from), to: topicAddress(to), value: BigInt(log.data) })
    } else if (log.topics.length === 4 && id) {
      nfts.push({ collection: log.address, from: topicAddress(from), to: topicAddress(to), tokenId: BigInt(id) })
    }
  }
  return { erc20, nfts }
}

function eventsOf<const abi extends Abi>(abi: abi, logs: readonly ReceiptLog[]) {
  return parseEventLogs({ abi, logs: logs as Log[] })
}

function pick<T>(items: readonly T[], prefer: (item: T) => boolean): T | undefined {
  return items.find(prefer) ?? items[0]
}

/**
 * The token an event's amount was paid in: the ERC-20 that moved exactly that amount in the same transaction, else
 * `fallback` (a Spoke reserve, read later). A zero amount names no token.
 */
function sourceFor(erc20: readonly Erc20Transfer[], amount: bigint, fallback: TokenSource | null): TokenSource | null {
  if (amount === 0n) return fallback
  const match = erc20.find((transfer) => transfer.value === amount)
  return match ? { token: match.token } : fallback
}

/** Adds `amount` of `source` to `list`, summing a token already listed. */
function addAmount(list: TokenAmount[], source: TokenSource | null, amount: bigint) {
  if (!source || amount === 0n) return
  if ("token" in source) {
    const existing = list.find((entry) => "token" in entry.source && same(entry.source.token, source.token))
    if (existing) {
      existing.amount += amount
      return
    }
  }
  list.push({ source, amount })
}

function plain(wallet: Address | null): DecodedAction {
  return { kind: "transaction", wallet, amounts: [], market: null, fees: [], nft: null }
}

export function decodeReceiptAction(input: {
  tx: ReceiptTx
  logs: readonly ReceiptLog[]
  trusted: TrustedContracts
  /** The signed-in wallet: picks its own trade out of a CoW settlement of several. */
  viewer?: Address | null
}): DecodedAction {
  const { tx, logs, trusted } = input
  const fromRouter = logs.filter((log) => trusted.routers.some((router) => same(router, log.address)))
  // Both routers emit the same `FeePaid`; its `action` is the router call's selector.
  const feePaid = eventsOf(avanaActionRouterAbi, fromRouter).flatMap((event) =>
    event.eventName === "FeePaid" ? [event] : [],
  )
  const sentToRouter = tx.to !== null && trusted.routers.some((router) => same(router, tx.to))
  const functionName =
    feePaid.map((event) => ROUTER_FUNCTIONS.get(event.args.action.toLowerCase())).find(Boolean) ??
    (sentToRouter ? ROUTER_FUNCTIONS.get(tx.input.slice(0, 10).toLowerCase()) : undefined)

  if (functionName || sentToRouter) {
    const kind = (functionName && ROUTER_KIND[functionName]) || "transaction"
    const wallet = feePaid[0]?.args.wallet ?? tx.from
    const fees: TokenAmount[] = []
    for (const event of feePaid) addAmount(fees, { token: event.args.token }, event.args.amount)
    return { ...routerAction(kind, functionName ?? "", wallet, logs), fees }
  }
  return (
    swapAction(tx, logs, input.viewer ?? null) ??
    cooldownAction(tx, logs, trusted) ??
    tokenSwapAction(tx, logs) ??
    plain(tx.from)
  )
}

/**
 * A Uniswap swap (Sepolia's Universal Router, no Avana or CoW event): the sender paid one token and received another,
 * with no NFT moved. Its receipt reads as a swap ("Swap 0.001 WBTC → 6.1667 LINK") instead of a bare transaction (#49).
 */
function tokenSwapAction(tx: ReceiptTx, logs: readonly ReceiptLog[]): DecodedAction | null {
  const { erc20, nfts } = transfersOf(logs)
  if (nfts.length > 0) return null
  const sentOut = erc20.filter((transfer) => same(transfer.from, tx.from) && transfer.value > 0n)
  const received = erc20.filter((transfer) => same(transfer.to, tx.from) && transfer.value > 0n)
  const soldTokens = new Set(sentOut.map((transfer) => transfer.token.toLowerCase()))
  const boughtTokens = new Set(received.map((transfer) => transfer.token.toLowerCase()))
  if (soldTokens.size !== 1 || boughtTokens.size !== 1) return null
  const sold = sentOut[0]!.token
  const bought = received[0]!.token
  if (same(sold, bought)) return null
  const total = (list: readonly Erc20Transfer[]) => list.reduce((sum, transfer) => sum + transfer.value, 0n)
  return {
    kind: "swap",
    wallet: tx.from,
    amounts: [
      { source: { token: sold }, amount: total(sentOut) },
      { source: { token: bought }, amount: total(received) },
    ],
    market: { kind: "venue", name: "Uniswap Router" },
    fees: [],
    nft: null,
  }
}

/** The amounts, market and NFT of a router call, from the events of the contracts it called. */
function routerAction(
  kind: ReceiptActionKind,
  functionName: string,
  wallet: Address,
  logs: readonly ReceiptLog[],
): Omit<DecodedAction, "fees"> {
  const { erc20, nfts } = transfersOf(logs)
  const spoke = eventsOf(aaveV4SpokeAbi, logs)
  const adapter = eventsOf(aaveAdapterAbi, logs)
  const vault = eventsOf(lpVaultAbi, logs)
  const amounts: TokenAmount[] = []
  let market: ActionMarket | null = null
  let nft: DecodedAction["nft"] = null
  const reserveOf = (address: Address, reserveId: bigint): TokenSource => ({ spoke: address, reserveId })
  const lpMarket = (address: Address, marketId: bigint): ActionMarket => ({ kind: "lp-market", adapter: address, marketId })

  switch (kind) {
    case "deposit": {
      const supply = pick(
        spoke.flatMap((event) => (event.eventName === "Supply" ? [event] : [])),
        (event) => same(event.args.user, wallet),
      )
      if (supply) {
        const { reserveId, suppliedAmount } = supply.args
        addAmount(amounts, sourceFor(erc20, suppliedAmount, reserveOf(supply.address, reserveId)), suppliedAmount)
        market = { kind: "spoke", spoke: supply.address, reserveId }
      }
      break
    }
    case "withdraw": {
      const withdrawal = pick(
        spoke.flatMap((event) => (event.eventName === "Withdraw" ? [event] : [])),
        (event) => same(event.args.user, wallet),
      )
      if (withdrawal) {
        const { reserveId, withdrawnAmount } = withdrawal.args
        addAmount(amounts, sourceFor(erc20, withdrawnAmount, reserveOf(withdrawal.address, reserveId)), withdrawnAmount)
        market = { kind: "spoke", spoke: withdrawal.address, reserveId }
      }
      break
    }
    case "borrow": {
      const borrowed = pick(
        adapter.flatMap((event) => (event.eventName === "Borrowed" ? [event] : [])),
        (event) => same(event.args.wallet, wallet),
      )
      if (borrowed) {
        const { amount, reserveId, marketId } = borrowed.args
        const draw = spoke
          .flatMap((event) => (event.eventName === "Borrow" ? [event] : []))
          .find((event) => event.args.reserveId === reserveId)
        addAmount(amounts, sourceFor(erc20, amount, draw ? reserveOf(draw.address, reserveId) : null), amount)
        market = lpMarket(borrowed.address, marketId)
      }
      break
    }
    case "repay": {
      const repaid = pick(
        adapter.flatMap((event) => (event.eventName === "Repaid" ? [event] : [])),
        (event) => same(event.args.wallet, wallet),
      )
      const withCollateral = eventsOf(flashloanRepayAbi, logs).find(
        (event) => event.eventName === "RepaidWithCollateral" && same(event.args.wallet, wallet),
      )
      if (withCollateral) {
        addAmount(amounts, { token: withCollateral.args.asset }, withCollateral.args.repaid)
      } else if (repaid) {
        const { amount, reserveId } = repaid.args
        const restore = spoke
          .flatMap((event) => (event.eventName === "Repay" ? [event] : []))
          .find((event) => event.args.reserveId === reserveId)
        addAmount(amounts, sourceFor(erc20, amount, restore ? reserveOf(restore.address, reserveId) : null), amount)
      }
      if (repaid) market = lpMarket(repaid.address, repaid.args.marketId)
      break
    }
    case "pledge": {
      const pledged = pick(
        adapter.flatMap((event) => (event.eventName === "Pledged" ? [event] : [])),
        (event) => same(event.args.wallet, wallet),
      )
      if (pledged) market = lpMarket(pledged.address, pledged.args.marketId)
      const moved = nfts.find((transfer) => same(transfer.from, wallet))
      if (moved) nft = { collection: moved.collection, tokenId: moved.tokenId }
      break
    }
    case "add-liquidity":
    case "remove": {
      const eventName = kind === "add-liquidity" ? "LiquidityAdded" : "LiquidityRemoved"
      for (const event of vault) {
        if (event.eventName !== eventName) continue
        const { amount0, amount1 } = event.args as { amount0: bigint; amount1: bigint }
        addAmount(amounts, sourceFor(erc20, amount0, null), amount0)
        addAmount(amounts, sourceFor(erc20, amount1, null), amount1)
      }
      if (kind === "remove" && vault.some((event) => event.eventName === "PositionReleased")) {
        const returned = nfts.find((transfer) => same(transfer.to, wallet))
        if (returned) nft = { collection: returned.collection, tokenId: returned.tokenId }
      }
      break
    }
    case "loop":
    case "deleverage":
    case "close": {
      const executed = eventsOf(LOOP_EXECUTOR_ABI, logs).find(
        (event) => (event.eventName === "LoopExecuted" || event.eventName === "UnwindExecuted") && same(event.args.wallet, wallet),
      )
      const adapterAddress = adapter[0]?.address
      if (executed?.eventName === "LoopExecuted") {
        const { reserveId, marketId, totals } = executed.args
        const draw = spoke
          .flatMap((event) => (event.eventName === "Borrow" ? [event] : []))
          .find((event) => event.args.reserveId === reserveId)
        const source = draw ? sourceFor(erc20, draw.args.drawnAmount, reserveOf(draw.address, reserveId)) : null
        addAmount(amounts, source, totals.borrowed)
        if (adapterAddress) market = lpMarket(adapterAddress, marketId)
      } else if (executed?.eventName === "UnwindExecuted") {
        const { reserveId, marketId, totals } = executed.args
        const restore = spoke
          .flatMap((event) => (event.eventName === "Repay" ? [event] : []))
          .find((event) => event.args.reserveId === reserveId)
        const source = restore
          ? sourceFor(erc20, restore.args.totalAmountRepaid, reserveOf(restore.address, reserveId))
          : null
        addAmount(amounts, source, totals.repaid)
        if (adapterAddress) market = lpMarket(adapterAddress, marketId)
        // The router call names deleverage or close; a wrapped call without one reads the totals.
        if (!functionName) kind = totals.closed ? "close" : "deleverage"
      }
      break
    }
    case "collect-fees": {
      for (const event of vault) {
        if (event.eventName !== "FeesCollected") continue
        addAmount(amounts, sourceFor(erc20, event.args.amount0, null), event.args.amount0)
        addAmount(amounts, sourceFor(erc20, event.args.amount1, null), event.args.amount1)
      }
      break
    }
    case "claim": {
      for (const event of eventsOf(UMBRELLA_EVENTS, logs)) {
        if (event.eventName !== "RewardClaimed" || !same(event.args.user, wallet)) continue
        addAmount(amounts, { token: event.args.reward }, event.args.amount)
        market ??= { kind: "stake-token", stakeToken: event.args.asset }
      }
      break
    }
    case "stake":
    case "unstake": {
      // The stake token mints to (or burns from) the wallet; the Hub asset's own vault moves the asset for the router.
      const eventName = kind === "stake" ? "Deposit" : "Withdraw"
      const vaultEvents = eventsOf(UMBRELLA_EVENTS, logs).flatMap((event) =>
        event.eventName === eventName ? [event as typeof event & { args: { owner: Address; assets: bigint } }] : [],
      )
      const stakeEvent = vaultEvents.find((event) => same(event.args.owner, wallet))
      const assetEvent = vaultEvents.find((event) => !same(event.args.owner, wallet)) ?? stakeEvent
      if (assetEvent) addAmount(amounts, sourceFor(erc20, assetEvent.args.assets, null), assetEvent.args.assets)
      if (stakeEvent) market = { kind: "stake-token", stakeToken: stakeEvent.address }
      break
    }
  }
  return { kind, wallet, amounts, market, nft }
}

/** A CoW Protocol trade the settlement filled, or an EthFlow order the wallet placed (filled later). */
function swapAction(tx: ReceiptTx, logs: readonly ReceiptLog[], viewer: Address | null): DecodedAction | null {
  const venue: ActionMarket = { kind: "venue", name: "CoW Protocol" }
  const trades = eventsOf(
    COW_EVENTS,
    logs.filter((log) => same(log.address, COW_SETTLEMENT)),
  ).flatMap((event) => (event.eventName === "Trade" ? [event] : []))
  const trade = pick(trades, (event) => same(event.args.owner, viewer))
  if (trade) {
    const { owner, sellToken, buyToken, sellAmount, buyAmount } = trade.args
    return {
      kind: "swap",
      wallet: owner,
      amounts: [
        { source: { token: sellToken }, amount: sellAmount },
        { source: { token: buyToken }, amount: buyAmount },
      ],
      market: venue,
      fees: [],
      nft: null,
    }
  }
  const placement = eventsOf(
    COW_EVENTS,
    logs.filter((log) => same(log.address, COW_ETH_FLOW)),
  ).find((event) => event.eventName === "OrderPlacement")
  if (placement?.eventName === "OrderPlacement") {
    const { order } = placement.args
    return {
      kind: "swap",
      wallet: placement.args.sender ?? tx.from,
      amounts: [
        { source: { token: NATIVE_TOKEN }, amount: order.sellAmount },
        { source: { token: order.buyToken }, amount: order.buyAmount },
      ],
      market: venue,
      fees: [],
      nft: null,
      orderOnly: true,
    }
  }
  return null
}

/** A direct `cooldown()` on an Umbrella stake token: no tokens move, the stake shares start their cooldown. */
function cooldownAction(tx: ReceiptTx, logs: readonly ReceiptLog[], trusted: TrustedContracts): DecodedAction | null {
  const stakeToken = tx.to
  if (!stakeToken || tx.input.slice(0, 10).toLowerCase() !== COOLDOWN_SELECTOR) return null
  const listed = trusted.stakeTokens ?? []
  if (listed.length > 0 && !listed.some((token) => same(token, stakeToken))) return null
  const updated = eventsOf(
    UMBRELLA_EVENTS,
    logs.filter((log) => same(log.address, stakeToken)),
  ).find((event) => event.eventName === "StakerCooldownUpdated" && same(event.args.user, tx.from))
  const amounts: TokenAmount[] = []
  if (updated?.eventName === "StakerCooldownUpdated") addAmount(amounts, { token: stakeToken }, updated.args.amount)
  return { kind: "cooldown", wallet: tx.from, amounts, market: { kind: "stake-token", stakeToken }, fees: [], nft: null }
}
