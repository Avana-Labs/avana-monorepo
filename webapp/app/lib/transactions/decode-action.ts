import {
  aaveAdapterAbi,
  aaveV4SpokeAbi,
  avanaActionRouterAbi,
  avanaBorrowRouterAbi,
  flashloanRepayAbi,
  lpVaultAbi,
} from "@avana/protocol/abis"
import {
  parseAbi,
  parseEventLogs,
  toEventSelector,
  toFunctionSelector,
  zeroAddress,
  type Abi,
  type AbiEvent,
  type AbiFunction,
  type Address,
  type Hex,
  type Log,
} from "viem"
import { LOOP_EXECUTOR_ABI } from "@/app/lib/loop-system/abi"

/**
 * Names the Avana action a mined transaction carried, from its logs, for the in-app receipt. Only logs the receipt
 * can trust are read: an Avana router's call (the transaction was sent to a router, or a router emitted `FeePaid`),
 * an AaveAdapter the routers list (a wallet batch that called it itself), a CoW Protocol settlement or EthFlow order,
 * or an Umbrella cooldown. Anything else stays a plain "transaction", so a contract that copies Avana's event
 * signatures cannot make a receipt show an Avana action.
 *
 * A transaction can carry several actions (a wallet batch that pledged and then borrowed or looped): each is decoded,
 * the main one names the receipt (a Loop over its pledge, a borrow over its pledge) and the others are its `legs`.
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

/** `lp`: the amount is a market's vault-token credit (the LP collateral a pledge or a removal moved), read as LP. */
export type TokenAmount = { source: TokenSource; amount: bigint; unit?: "lp" }

export type ActionMarket =
  | { kind: "spoke"; spoke: Address; reserveId: bigint }
  | { kind: "lp-market"; adapter: Address; marketId: bigint }
  /** An LP action whose events name no market id (a removal, added liquidity): the market's vault token names it. */
  | { kind: "vault-token"; adapter: Address; vaultToken: Address }
  | { kind: "stake-token"; stakeToken: Address }
  | { kind: "venue"; name: string }

/** One action of a transaction that carried several (a pledge and a borrow, a pledge and a loop). */
export type ActionLeg = {
  kind: ReceiptActionKind
  amounts: TokenAmount[]
  market: ActionMarket | null
  nft: { collection: Address; tokenId: bigint } | null
}

export type DecodedAction = {
  kind: ReceiptActionKind
  /** The account the action is for: the wallet that called the router, or a swap order's owner. */
  wallet: Address | null
  /** What the action moved, main amount first: a swap sells then buys; an LP moves token0 then token1. */
  amounts: TokenAmount[]
  market: ActionMarket | null
  /** Avana's front-end fee paid in the transaction (`FeePaid`, or paid straight to the fee recipient), per token. */
  fees: TokenAmount[]
  /** The LP position NFT a pledge or a removal moved. */
  nft: { collection: Address; tokenId: bigint } | null
  /** An EthFlow order placed on chain: it fills in a later transaction, so its buy amount is the minimum. */
  orderOnly?: boolean
  /** The transaction's other actions, after the main one (`kind`): a Loop that pledged first also lists the pledge. */
  legs?: ActionLeg[]
}

export type ReceiptTx = { from: Address; to: Address | null; input: Hex }
export type ReceiptLog = Pick<Log, "address" | "topics" | "data">

export type TrustedContracts = {
  /** Avana's routers on the transaction's chain (`deployments.routers`). */
  routers: readonly Address[]
  /** Umbrella stake tokens whose direct `cooldown()` the receipt names; any stake token when empty. */
  stakeTokens?: readonly Address[]
  /**
   * The AaveAdapters the routers list (`targetKind` Adapter), read on chain for the transaction's emitters: their events
   * name a wallet batch's pledge or removal that called the adapter itself, with no router event. Absent: a router's
   * transaction reads the adapter events in it, and no other transaction does.
   */
  adapters?: readonly Address[]
  /** The routers' `feeRecipient`: a wallet batch paid its Avana fee to it straight from the wallet. */
  feeRecipients?: readonly Address[]
}

/** The AaveAdapter events that each name one wallet action. */
const ADAPTER_ACTION_EVENTS = new Set(["Pledged", "Borrowed", "Repaid", "Withdrawn", "LiquidityAdded"])
/** The topic0 of every AaveAdapter event that names a wallet action: which logs' emitters to check against the routers. */
export const ADAPTER_ACTION_TOPICS: ReadonlySet<string> = new Set(
  (aaveAdapterAbi as readonly { type: string; name?: string }[])
    .filter((item) => item.type === "event" && ADAPTER_ACTION_EVENTS.has(item.name ?? ""))
    .map((item) => toEventSelector(item as AbiEvent).toLowerCase()),
)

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

/** Which of a transaction's actions names its receipt: a Loop over the pledge it opened with, a debt over collateral. */
const LEG_RANK: Readonly<Partial<Record<ReceiptActionKind, number>>> = {
  loop: 0,
  deleverage: 0,
  close: 0,
  borrow: 1,
  repay: 2,
  remove: 3,
  pledge: 4,
  "add-liquidity": 5,
}
const rankOf = (kind: ReceiptActionKind) => LEG_RANK[kind] ?? 6

/** The kinds a router call names that the AaveAdapter's own events also tell (`adapterLegs`). */
const ADAPTER_KINDS: ReadonlySet<ReceiptActionKind> = new Set([
  "pledge",
  "borrow",
  "repay",
  "remove",
  "add-liquidity",
  "loop",
  "deleverage",
  "close",
])

export function decodeReceiptAction(input: {
  tx: ReceiptTx
  logs: readonly ReceiptLog[]
  trusted: TrustedContracts
  /** The signed-in wallet: picks its own trade out of a CoW settlement of several. */
  viewer?: Address | null
}): DecodedAction {
  const { tx, logs, trusted } = input
  const viewer = input.viewer ?? null
  const fromRouter = logs.filter((log) => trusted.routers.some((router) => same(router, log.address)))
  // Both routers emit the same `FeePaid`; its `action` is the router call's selector. A batch can call them twice.
  const feePaid = eventsOf(avanaActionRouterAbi, fromRouter).flatMap((event) =>
    event.eventName === "FeePaid" ? [event] : [],
  )
  const sentToRouter = tx.to !== null && trusted.routers.some((router) => same(router, tx.to))
  const names: string[] = []
  const calldataName = sentToRouter ? ROUTER_FUNCTIONS.get(tx.input.slice(0, 10).toLowerCase()) : undefined
  for (const name of [...feePaid.map((event) => ROUTER_FUNCTIONS.get(event.args.action.toLowerCase())), calldataName]) {
    if (name && !names.includes(name)) names.push(name)
  }
  const viaRouter = names.length > 0 || sentToRouter

  // The adapter events the receipt trusts: from a listed adapter, or, before the adapters are known, any in a router's
  // transaction (the router only calls the adapters it lists).
  const adapterScope = trusted.adapters
    ? logs.filter((log) => trusted.adapters!.some((adapter) => same(adapter, log.address)))
    : viaRouter
      ? logs
      : []
  const adapterEvents = eventsOf(aaveAdapterAbi, adapterScope)
  const wallet: Address =
    feePaid[0]?.args.wallet ??
    (viaRouter ? tx.from : walletOfAdapterEvents(adapterEvents, tx.from, viewer)) ??
    tx.from
  const legs: ActionLeg[] = adapterLegs(wallet, logs, adapterEvents, viaRouter, names)
  for (const name of names) {
    const kind = ROUTER_KIND[name] ?? "transaction"
    if (ADAPTER_KINDS.has(kind) && legs.some((leg) => leg.kind === kind)) continue
    legs.push(routerAction(kind, name, wallet, logs))
  }
  if (legs.length === 0 && viaRouter) legs.push(routerAction("transaction", "", wallet, logs))
  if (legs.length === 0) {
    return swapAction(tx, logs, viewer) ?? cooldownAction(tx, logs, trusted) ?? tokenSwapAction(tx, logs) ?? plain(tx.from)
  }
  // Stable: actions of one rank keep the transaction's order.
  const [main, ...rest] = legs
    .map((leg, index) => ({ leg, index }))
    .sort((a, b) => rankOf(a.leg.kind) - rankOf(b.leg.kind) || a.index - b.index)
    .map(({ leg }) => leg)
  return { ...main!, wallet, fees: feesOf(wallet, logs, feePaid, trusted.feeRecipients ?? []), ...(rest.length ? { legs: rest } : {}) }
}

/**
 * The wallet a transaction with no router event acted for: the one its adapter events name, the sender's own first
 * (a wallet batch is sent by the wallet), then the viewer's.
 */
function walletOfAdapterEvents(
  events: ReturnType<typeof eventsOf<typeof aaveAdapterAbi>>,
  sender: Address,
  viewer: Address | null,
): Address | null {
  const wallets = events.flatMap((event) =>
    ADAPTER_ACTION_EVENTS.has(event.eventName) ? [(event.args as { wallet: Address }).wallet] : [],
  )
  return wallets.find((wallet) => same(wallet, sender)) ?? wallets.find((wallet) => same(wallet, viewer)) ?? wallets[0] ?? null
}

/**
 * Avana's fee, per token: every `FeePaid`, and what the wallet paid the fee recipient straight (a wallet batch's pledge
 * or removal pays its fee in a transfer of its own). A transfer a `FeePaid` already stands for is not counted twice.
 */
function feesOf(
  wallet: Address,
  logs: readonly ReceiptLog[],
  feePaid: readonly { args: { token: Address; amount: bigint; recipient: Address } }[],
  feeRecipients: readonly Address[],
): TokenAmount[] {
  const fees: TokenAmount[] = []
  for (const event of feePaid) addAmount(fees, { token: event.args.token }, event.args.amount)
  const recipients = [...feeRecipients, ...feePaid.map((event) => event.args.recipient)]
  if (recipients.length === 0) return fees
  const paid = transfersOf(logs).erc20.filter((transfer) => recipients.some((recipient) => same(recipient, transfer.to)))
  const claimed = new Set<number>()
  for (const event of feePaid) {
    const index = paid.findIndex(
      (transfer, at) =>
        !claimed.has(at) && same(transfer.token, event.args.token) && transfer.value === event.args.amount,
    )
    if (index >= 0) claimed.add(index)
  }
  paid.forEach((transfer, at) => {
    if (!claimed.has(at) && same(transfer.from, wallet)) addAmount(fees, { token: transfer.token }, transfer.value)
  })
  return fees
}

/**
 * Every wallet action the AaveAdapter's events name, in the transaction's order: a loop, deleverage or close (its
 * LoopExecutor event, which stands for the adapter steps it took), then each pledge, borrow, repayment, removal and
 * liquidity added that is not one of those steps. `names` are the router calls, which name a deleverage or a close.
 */
function adapterLegs(
  wallet: Address,
  logs: readonly ReceiptLog[],
  adapterEvents: ReturnType<typeof eventsOf<typeof aaveAdapterAbi>>,
  viaRouter: boolean,
  names: readonly string[],
): ActionLeg[] {
  const mine = adapterEvents.filter(
    (event) => ADAPTER_ACTION_EVENTS.has(event.eventName) && same((event.args as { wallet: Address }).wallet, wallet),
  )
  if (mine.length === 0) return []
  const { erc20, nfts } = transfersOf(logs)
  const spoke = eventsOf(aaveV4SpokeAbi, logs)
  const vault = eventsOf(lpVaultAbi, logs)
  const reserveOf = (address: Address, reserveId: bigint): TokenSource => ({ spoke: address, reserveId })
  const used = new Set<number>()
  const legs: { at: number; leg: ActionLeg }[] = []

  // The executor is the contract the adapter paid a loop's borrow to, or took an unwind's repayment from: only its
  // event, outside a router's call, says the steps were a loop.
  const executors = new Set(
    mine.flatMap((event) =>
      event.eventName === "Borrowed"
        ? [event.args.recipient.toLowerCase()]
        : event.eventName === "Repaid"
          ? [event.args.payer.toLowerCase()]
          : event.eventName === "Withdrawn"
            ? [event.args.recipient.toLowerCase()]
            : [],
    ),
  )
  const executed = eventsOf(LOOP_EXECUTOR_ABI, logs).filter(
    (event) =>
      (event.eventName === "LoopExecuted" || event.eventName === "UnwindExecuted") &&
      same(event.args.wallet, wallet) &&
      (viaRouter || executors.has(event.address.toLowerCase())),
  )
  for (const event of executed) {
    const { reserveId, marketId, positionKey } = event.args
    const executor = event.address
    let adapterAddress: Address | undefined
    mine.forEach((step, index) => {
      const ofLoop =
        (step.eventName === "Borrowed" && same(step.args.recipient, executor) && step.args.marketId === marketId) ||
        (step.eventName === "Repaid" && same(step.args.payer, executor) && step.args.marketId === marketId) ||
        (step.eventName === "LiquidityAdded" && step.args.positionKey === positionKey) ||
        (step.eventName === "Withdrawn" && same(step.args.recipient, executor) && step.args.positionKey === positionKey)
      if (!ofLoop) return
      used.add(index)
      adapterAddress ??= step.address
    })
    adapterAddress ??= mine[0]!.address
    const amounts: TokenAmount[] = []
    let kind: ReceiptActionKind
    if (event.eventName === "LoopExecuted") {
      kind = "loop"
      const draw = spoke
        .flatMap((log) => (log.eventName === "Borrow" ? [log] : []))
        .find((log) => log.args.reserveId === reserveId)
      const source = draw ? sourceFor(erc20, draw.args.drawnAmount, reserveOf(draw.address, reserveId)) : null
      addAmount(amounts, source, event.args.totals.borrowed)
    } else {
      const called = names.map((name) => ROUTER_KIND[name]).find((named) => named === "deleverage" || named === "close")
      kind = called ?? (event.args.totals.closed ? "close" : "deleverage")
      const restore = spoke
        .flatMap((log) => (log.eventName === "Repay" ? [log] : []))
        .find((log) => log.args.reserveId === reserveId)
      const source = restore
        ? sourceFor(erc20, restore.args.totalAmountRepaid, reserveOf(restore.address, reserveId))
        : null
      addAmount(amounts, source, event.args.totals.repaid)
    }
    // Ahead of the adapter's own actions: the steps it stands for come before its event.
    legs.push({ at: -1, leg: { kind, amounts, market: { kind: "lp-market", adapter: adapterAddress, marketId }, nft: null } })
  }

  const withCollateral = eventsOf(flashloanRepayAbi, logs).filter(
    (event) => event.eventName === "RepaidWithCollateral" && same(event.args.wallet, wallet),
  )
  const nftsTaken = new Set<number>()
  const nftOf = (match: (transfer: NftTransfer) => boolean) => {
    const index = nfts.findIndex((transfer, at) => !nftsTaken.has(at) && match(transfer))
    if (index < 0) return null
    nftsTaken.add(index)
    return { collection: nfts[index]!.collection, tokenId: nfts[index]!.tokenId }
  }
  /** The market's vault token: what the adapter minted (`from` zero) or burned (`to` zero) for the credit. */
  const vaultTokenOf = (adapter: Address, credit: bigint, minted: boolean) =>
    erc20.find(
      (transfer) =>
        transfer.value === credit &&
        (minted
          ? same(transfer.from, zeroAddress) && same(transfer.to, adapter)
          : same(transfer.from, adapter) && same(transfer.to, zeroAddress)),
    )?.token ?? null

  mine.forEach((event, index) => {
    if (used.has(index)) return
    const at = index
    const amounts: TokenAmount[] = []
    switch (event.eventName) {
      case "Pledged": {
        const { marketId, credit } = event.args
        const vaultToken = vaultTokenOf(event.address, credit, true)
        if (vaultToken) amounts.push({ source: { token: vaultToken }, amount: credit, unit: "lp" })
        const nft = nftOf((transfer) => same(transfer.from, wallet))
        legs.push({ at, leg: { kind: "pledge", amounts, market: { kind: "lp-market", adapter: event.address, marketId }, nft } })
        return
      }
      case "Borrowed": {
        const { amount, reserveId, marketId } = event.args
        const draw = spoke
          .flatMap((log) => (log.eventName === "Borrow" ? [log] : []))
          .find((log) => log.args.reserveId === reserveId)
        addAmount(amounts, sourceFor(erc20, amount, draw ? reserveOf(draw.address, reserveId) : null), amount)
        legs.push({ at, leg: { kind: "borrow", amounts, market: { kind: "lp-market", adapter: event.address, marketId }, nft: null } })
        return
      }
      case "Repaid": {
        const { amount, reserveId, marketId } = event.args
        const collateral = withCollateral[0]
        if (collateral?.eventName === "RepaidWithCollateral") {
          addAmount(amounts, { token: collateral.args.asset }, collateral.args.repaid)
        } else {
          const restore = spoke
            .flatMap((log) => (log.eventName === "Repay" ? [log] : []))
            .find((log) => log.args.reserveId === reserveId)
          addAmount(amounts, sourceFor(erc20, amount, restore ? reserveOf(restore.address, reserveId) : null), amount)
        }
        legs.push({ at, leg: { kind: "repay", amounts, market: { kind: "lp-market", adapter: event.address, marketId }, nft: null } })
        return
      }
      case "Withdrawn": {
        const { positionKey, burned } = event.args
        for (const removed of vault) {
          if (removed.eventName !== "LiquidityRemoved" || removed.args.positionKey !== positionKey) continue
          addAmount(amounts, sourceFor(erc20, removed.args.amount0, null), removed.args.amount0)
          addAmount(amounts, sourceFor(erc20, removed.args.amount1, null), removed.args.amount1)
        }
        const released = vault.some(
          (log) => log.eventName === "PositionReleased" && log.args.positionKey === positionKey,
        )
        const nft = released ? nftOf((transfer) => same(transfer.to, wallet)) : null
        const vaultToken = vaultTokenOf(event.address, burned, false)
        // The whole position back reads as its LP credit, as the pool's Activity row does.
        if (amounts.length === 0 && vaultToken) amounts.push({ source: { token: vaultToken }, amount: burned, unit: "lp" })
        const market: ActionMarket | null = vaultToken
          ? { kind: "vault-token", adapter: event.address, vaultToken }
          : null
        legs.push({ at, leg: { kind: "remove", amounts, market, nft } })
        return
      }
      case "LiquidityAdded": {
        const { positionKey, credit } = event.args
        for (const added of vault) {
          if (added.eventName !== "LiquidityAdded" || added.args.positionKey !== positionKey) continue
          addAmount(amounts, sourceFor(erc20, added.args.amount0, null), added.args.amount0)
          addAmount(amounts, sourceFor(erc20, added.args.amount1, null), added.args.amount1)
        }
        const vaultToken = vaultTokenOf(event.address, credit, true)
        const market: ActionMarket | null = vaultToken
          ? { kind: "vault-token", adapter: event.address, vaultToken }
          : null
        legs.push({ at, leg: { kind: "add-liquidity", amounts, market, nft: null } })
        return
      }
    }
  })
  return legs.sort((a, b) => a.at - b.at).map(({ leg }) => leg)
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
