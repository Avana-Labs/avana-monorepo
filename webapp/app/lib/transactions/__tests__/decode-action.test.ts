import {
  aaveAdapterAbi,
  aaveV4SpokeAbi,
  avanaActionRouterAbi,
  avanaBorrowRouterAbi,
  flashloanRepayAbi,
  lpVaultAbi,
} from "@avana/protocol/abis"
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseAbi,
  toFunctionSelector,
  type Abi,
  type AbiEvent,
  type AbiFunction,
  type AbiParameter,
  type Address,
  type Hex,
} from "viem"
import { describe, expect, it } from "vitest"
import { LOOP_EXECUTOR_ABI } from "@/app/lib/loop-system/abi"
import {
  COW_ETH_FLOW,
  COW_SETTLEMENT,
  NATIVE_TOKEN,
  decodeReceiptAction,
  type ReceiptLog,
  type ReceiptTx,
} from "@/app/lib/transactions/decode-action"

// Plain numeric addresses: their checksummed form is the same string, so decoded addresses compare as written.
const WALLET: Address = "0x7000000000000000000000000000000000000001"
const OTHER: Address = "0x7000000000000000000000000000000000000002"
const SOLVER: Address = "0x7000000000000000000000000000000000000003"
const ACTION_ROUTER: Address = "0x1000000000000000000000000000000000000001"
const BORROW_ROUTER: Address = "0x1000000000000000000000000000000000000002"
const SPOKE: Address = "0x2000000000000000000000000000000000000001"
const HUB: Address = "0x2000000000000000000000000000000000000002"
const USDC: Address = "0x3000000000000000000000000000000000000001"
const GHO: Address = "0x3000000000000000000000000000000000000002"
const WETH: Address = "0x3000000000000000000000000000000000000003"
const ADAPTER: Address = "0x4000000000000000000000000000000000000001"
const LP_VAULT: Address = "0x4000000000000000000000000000000000000002"
const NPM: Address = "0x4000000000000000000000000000000000000003"
const EXECUTOR: Address = "0x4000000000000000000000000000000000000004"
const FLASH_REPAY: Address = "0x4000000000000000000000000000000000000005"
const STAKE: Address = "0x5000000000000000000000000000000000000001"
const TOKENIZATION: Address = "0x5000000000000000000000000000000000000002"
const REWARDS: Address = "0x5000000000000000000000000000000000000003"
const FEE_RECIPIENT: Address = "0x6000000000000000000000000000000000000001"
const KEY: Hex = `0x${"ab".repeat(32)}`

const TRUSTED = { routers: [ACTION_ROUTER, BORROW_ROUTER] }

const ERC20 = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
const ERC721 = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"])
const UMBRELLA = parseAbi([
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
  "event StakerCooldownUpdated(address indexed user, uint256 amount, uint256 endOfCooldown, uint256 unstakeWindow)",
  "event RewardClaimed(address indexed asset, address indexed reward, address indexed user, address receiver, uint256 amount)",
])
const COW = parseAbi([
  "struct Order { address sellToken; address buyToken; address receiver; uint256 sellAmount; uint256 buyAmount; uint32 validTo; bytes32 appData; uint256 feeAmount; bytes32 kind; bool partiallyFillable; bytes32 sellTokenBalance; bytes32 buyTokenBalance; }",
  "struct OnchainSignature { uint8 scheme; bytes data; }",
  "event Trade(address indexed owner, address sellToken, address buyToken, uint256 sellAmount, uint256 buyAmount, uint256 feeAmount, bytes orderUid)",
  "event OrderPlacement(address indexed sender, Order order, OnchainSignature signature, bytes data)",
])

/** The zero value of an ABI parameter, so a fixture names only the fields a test reads. */
function zeroOf(param: AbiParameter): unknown {
  const array = param.type.match(/\[(\d*)\]$/)
  if (array) {
    const inner = { ...param, type: param.type.slice(0, -array[0].length) } as AbiParameter
    return array[1] ? Array.from({ length: Number(array[1]) }, () => zeroOf(inner)) : []
  }
  if (param.type === "tuple") {
    const components = (param as AbiParameter & { components: readonly AbiParameter[] }).components
    return Object.fromEntries(components.map((component) => [component.name, zeroOf(component)]))
  }
  if (param.type === "address") return "0x0000000000000000000000000000000000000000"
  if (param.type === "bool") return false
  if (param.type === "bytes") return "0x"
  if (param.type.startsWith("bytes")) return `0x${"00".repeat(Number(param.type.slice(5)))}`
  return 0n
}

/** A log of `eventName` from `address`, encoded from `abi` the way a contract emits it. */
function eventLog(abi: Abi, eventName: string, args: Record<string, unknown>, address: Address): ReceiptLog {
  const item = abi.find((entry): entry is AbiEvent => entry.type === "event" && entry.name === eventName)
  if (!item) throw new Error(`no event ${eventName}`)
  const value = (input: AbiParameter) => {
    const given = args[input.name ?? ""]
    if (given === undefined) return zeroOf(input)
    return input.type === "tuple" ? { ...(zeroOf(input) as object), ...(given as object) } : given
  }
  const indexed = Object.fromEntries(item.inputs.filter((input) => input.indexed).map((input) => [input.name, value(input)]))
  const topics = encodeEventTopics({ abi: [item], eventName, args: indexed } as never) as [Hex, ...Hex[]]
  const rest = item.inputs.filter((input) => !input.indexed)
  const data = rest.length ? encodeAbiParameters(rest, rest.map(value) as never) : "0x"
  return { address, topics, data }
}

const transfer = (token: Address, from: Address, to: Address, value: bigint) =>
  eventLog(ERC20, "Transfer", { from, to, value }, token)

function selector(abi: Abi, name: string): Hex {
  const item = abi.find((entry): entry is AbiFunction => entry.type === "function" && entry.name === name)
  if (!item) throw new Error(`no function ${name}`)
  return toFunctionSelector(item)
}

const feePaid = (router: Address, routerAbi: Abi, name: string, token: Address, amount: bigint) =>
  eventLog(
    avanaActionRouterAbi,
    "FeePaid",
    { wallet: WALLET, action: selector(routerAbi, name), token, amount, recipient: FEE_RECIPIENT },
    router,
  )

const actionTx = (name: string): ReceiptTx => ({ from: WALLET, to: ACTION_ROUTER, input: selector(avanaActionRouterAbi, name) })
const borrowTx = (name: string): ReceiptTx => ({ from: WALLET, to: BORROW_ROUTER, input: selector(avanaBorrowRouterAbi, name) })

describe("decodeReceiptAction: Lend", () => {
  it("reads a deposit's amount, token, Spoke and fee", () => {
    const action = decodeReceiptAction({
      tx: actionTx("supply"),
      trusted: TRUSTED,
      logs: [
        transfer(USDC, WALLET, ACTION_ROUTER, 1_000_000_000n),
        transfer(USDC, WALLET, FEE_RECIPIENT, 1_000_000n),
        transfer(USDC, ACTION_ROUTER, HUB, 1_000_000_000n),
        eventLog(aaveV4SpokeAbi, "Supply", { reserveId: 3n, caller: ACTION_ROUTER, user: WALLET, suppliedShares: 990n, suppliedAmount: 1_000_000_000n }, SPOKE),
        feePaid(ACTION_ROUTER, avanaActionRouterAbi, "supply", USDC, 1_000_000n),
      ],
    })
    expect(action).toMatchObject({
      kind: "deposit",
      wallet: WALLET,
      amounts: [{ source: { token: USDC }, amount: 1_000_000_000n }],
      market: { kind: "spoke", spoke: SPOKE, reserveId: 3n },
      fees: [{ source: { token: USDC }, amount: 1_000_000n }],
    })
  })

  it("names a withdrawal's Spoke reserve when no transfer carries its amount", () => {
    const action = decodeReceiptAction({
      tx: actionTx("withdraw"),
      trusted: TRUSTED,
      logs: [eventLog(aaveV4SpokeAbi, "Withdraw", { reserveId: 3n, caller: ACTION_ROUTER, user: WALLET, withdrawnAmount: 500n }, SPOKE)],
    })
    expect(action.kind).toBe("withdraw")
    expect(action.amounts).toEqual([{ source: { spoke: SPOKE, reserveId: 3n }, amount: 500n }])
    expect(action.fees).toEqual([])
  })
})

describe("decodeReceiptAction: Borrow", () => {
  it("reads a borrow's debt token from the Hub's transfer and its market from the adapter", () => {
    const action = decodeReceiptAction({
      tx: borrowTx("borrow"),
      trusted: TRUSTED,
      logs: [
        eventLog(aaveV4SpokeAbi, "Borrow", { reserveId: 5n, caller: ADAPTER, user: OTHER, drawnAmount: 2_000n }, SPOKE),
        transfer(GHO, HUB, BORROW_ROUTER, 2_000n),
        eventLog(aaveAdapterAbi, "Borrowed", { wallet: WALLET, marketId: 7n, reserveId: 5n, amount: 2_000n, recipient: BORROW_ROUTER }, ADAPTER),
        feePaid(BORROW_ROUTER, avanaBorrowRouterAbi, "borrow", GHO, 2n),
      ],
    })
    expect(action).toMatchObject({
      kind: "borrow",
      amounts: [{ source: { token: GHO }, amount: 2_000n }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: 7n },
      fees: [{ source: { token: GHO }, amount: 2n }],
    })
  })

  it("reads a repayment, and a repayment with collateral from FlashloanRepay", () => {
    const repaid = eventLog(aaveAdapterAbi, "Repaid", { wallet: WALLET, marketId: 7n, reserveId: 5n, amount: 800n, payer: BORROW_ROUTER }, ADAPTER)
    const plain = decodeReceiptAction({
      tx: borrowTx("repay"),
      trusted: TRUSTED,
      logs: [
        transfer(GHO, BORROW_ROUTER, HUB, 800n),
        eventLog(aaveV4SpokeAbi, "Repay", { reserveId: 5n, caller: ADAPTER, user: OTHER, totalAmountRepaid: 800n }, SPOKE),
        repaid,
      ],
    })
    expect(plain).toMatchObject({
      kind: "repay",
      amounts: [{ source: { token: GHO }, amount: 800n }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: 7n },
    })

    const withCollateral = decodeReceiptAction({
      tx: borrowTx("repayWithCollateral"),
      trusted: TRUSTED,
      logs: [
        repaid,
        eventLog(flashloanRepayAbi, "RepaidWithCollateral", { wallet: WALLET, positionKey: KEY, asset: GHO, repaid: 300n }, FLASH_REPAY),
      ],
    })
    expect(withCollateral.kind).toBe("repay")
    expect(withCollateral.amounts).toEqual([{ source: { token: GHO }, amount: 300n }])
  })

  it("reads a pledge's market and the LP NFT it moved", () => {
    const action = decodeReceiptAction({
      tx: borrowTx("pledge"),
      trusted: TRUSTED,
      logs: [
        eventLog(ERC721, "Transfer", { from: WALLET, to: LP_VAULT, tokenId: 42n }, NPM),
        eventLog(lpVaultAbi, "PositionPledged", { positionKey: KEY, account: OTHER, marketId: 7n, from: WALLET }, LP_VAULT),
        eventLog(aaveAdapterAbi, "Pledged", { wallet: WALLET, marketId: 7n, positionKey: KEY, credit: 10n }, ADAPTER),
      ],
    })
    expect(action).toMatchObject({
      kind: "pledge",
      amounts: [],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: 7n },
      nft: { collection: NPM, tokenId: 42n },
    })
  })

  it("reads both tokens a collateral removal returned", () => {
    const action = decodeReceiptAction({
      tx: borrowTx("withdrawCollateral"),
      trusted: TRUSTED,
      logs: [
        transfer(WETH, OTHER, WALLET, 10n ** 18n),
        transfer(USDC, OTHER, WALLET, 3_000_000_000n),
        eventLog(lpVaultAbi, "LiquidityRemoved", { positionKey: KEY, recipient: WALLET, amount0: 10n ** 18n, amount1: 3_000_000_000n }, LP_VAULT),
      ],
    })
    expect(action.kind).toBe("remove")
    expect(action.amounts).toEqual([
      { source: { token: WETH }, amount: 10n ** 18n },
      { source: { token: USDC }, amount: 3_000_000_000n },
    ])
  })
})

describe("decodeReceiptAction: Loop", () => {
  const draw = eventLog(aaveV4SpokeAbi, "Borrow", { reserveId: 5n, caller: ADAPTER, user: OTHER, drawnAmount: 1_000n }, SPOKE)
  const restore = eventLog(aaveV4SpokeAbi, "Repay", { reserveId: 5n, caller: ADAPTER, user: OTHER, totalAmountRepaid: 700n }, SPOKE)

  it("reads a loop's total borrowed from LoopExecuted", () => {
    const action = decodeReceiptAction({
      tx: borrowTx("loop"),
      trusted: TRUSTED,
      logs: [
        draw,
        transfer(GHO, HUB, ADAPTER, 1_000n),
        eventLog(aaveAdapterAbi, "Borrowed", { wallet: WALLET, marketId: 7n, reserveId: 5n, amount: 1_000n, recipient: EXECUTOR }, ADAPTER),
        eventLog(LOOP_EXECUTOR_ABI, "LoopExecuted", { wallet: WALLET, positionKey: KEY, marketId: 7n, reserveId: 5n, totals: { borrowed: 1_500n } }, EXECUTOR),
      ],
    })
    expect(action).toMatchObject({
      kind: "loop",
      amounts: [{ source: { token: GHO }, amount: 1_500n }],
      market: { kind: "lp-market", adapter: ADAPTER, marketId: 7n },
    })
  })

  it("names a deleverage and a close by the router call, with the total repaid", () => {
    const logs = [
      restore,
      transfer(GHO, ADAPTER, HUB, 700n),
      eventLog(aaveAdapterAbi, "Repaid", { wallet: WALLET, marketId: 7n, reserveId: 5n, amount: 700n, payer: EXECUTOR }, ADAPTER),
      eventLog(LOOP_EXECUTOR_ABI, "UnwindExecuted", { wallet: WALLET, positionKey: KEY, marketId: 7n, reserveId: 5n, totals: { repaid: 900n, closed: true } }, EXECUTOR),
    ]
    const close = decodeReceiptAction({ tx: borrowTx("close"), trusted: TRUSTED, logs })
    expect(close).toMatchObject({ kind: "close", amounts: [{ source: { token: GHO }, amount: 900n }] })
    expect(decodeReceiptAction({ tx: borrowTx("deleverage"), trusted: TRUSTED, logs }).kind).toBe("deleverage")
  })
})

describe("decodeReceiptAction: Umbrella", () => {
  it("reads a stake's asset amount and its stake token", () => {
    const action = decodeReceiptAction({
      tx: actionTx("stake"),
      trusted: TRUSTED,
      logs: [
        transfer(USDC, WALLET, ACTION_ROUTER, 1_000n),
        eventLog(UMBRELLA, "Deposit", { sender: ACTION_ROUTER, owner: ACTION_ROUTER, assets: 1_000n, shares: 990n }, TOKENIZATION),
        eventLog(UMBRELLA, "Deposit", { sender: ACTION_ROUTER, owner: WALLET, assets: 990n, shares: 990n }, STAKE),
        feePaid(ACTION_ROUTER, avanaActionRouterAbi, "stake", USDC, 1n),
      ],
    })
    expect(action).toMatchObject({
      kind: "stake",
      amounts: [{ source: { token: USDC }, amount: 1_000n }],
      market: { kind: "stake-token", stakeToken: STAKE },
      fees: [{ source: { token: USDC }, amount: 1n }],
    })
  })

  it("reads an unstake's asset amount", () => {
    const action = decodeReceiptAction({
      tx: actionTx("unstake"),
      trusted: TRUSTED,
      logs: [
        eventLog(UMBRELLA, "Withdraw", { sender: ACTION_ROUTER, receiver: ACTION_ROUTER, owner: WALLET, assets: 990n, shares: 990n }, STAKE),
        eventLog(UMBRELLA, "Withdraw", { sender: ACTION_ROUTER, receiver: ACTION_ROUTER, owner: ACTION_ROUTER, assets: 1_000n, shares: 990n }, TOKENIZATION),
        transfer(USDC, HUB, ACTION_ROUTER, 1_000n),
      ],
    })
    expect(action).toMatchObject({
      kind: "unstake",
      amounts: [{ source: { token: USDC }, amount: 1_000n }],
      market: { kind: "stake-token", stakeToken: STAKE },
    })
  })

  it("reads a cooldown on a listed stake token only", () => {
    const tx: ReceiptTx = { from: WALLET, to: STAKE, input: toFunctionSelector("function cooldown()") }
    const logs = [eventLog(UMBRELLA, "StakerCooldownUpdated", { user: WALLET, amount: 990n, endOfCooldown: 1n, unstakeWindow: 2n }, STAKE)]
    expect(decodeReceiptAction({ tx, logs, trusted: { ...TRUSTED, stakeTokens: [STAKE] } })).toMatchObject({
      kind: "cooldown",
      amounts: [{ source: { token: STAKE }, amount: 990n }],
      market: { kind: "stake-token", stakeToken: STAKE },
    })
    expect(decodeReceiptAction({ tx, logs, trusted: { ...TRUSTED, stakeTokens: [TOKENIZATION] } }).kind).toBe("transaction")
  })
})

describe("decodeReceiptAction: claims", () => {
  it("reads Umbrella rewards claimed", () => {
    const action = decodeReceiptAction({
      tx: actionTx("claimRewards"),
      trusted: TRUSTED,
      logs: [
        eventLog(UMBRELLA, "RewardClaimed", { asset: STAKE, reward: USDC, user: WALLET, receiver: ACTION_ROUTER, amount: 50n }, REWARDS),
        eventLog(UMBRELLA, "RewardClaimed", { asset: STAKE, reward: USDC, user: OTHER, receiver: OTHER, amount: 9n }, REWARDS),
      ],
    })
    expect(action).toMatchObject({
      kind: "claim",
      amounts: [{ source: { token: USDC }, amount: 50n }],
      market: { kind: "stake-token", stakeToken: STAKE },
    })
  })

  // A6 (3 Dec 2026): an LP fee claim reads "Collect fees", so it is its own kind; Umbrella's claim stays "claim".
  it("reads LP fees collected in both tokens", () => {
    const action = decodeReceiptAction({
      tx: borrowTx("collectFees"),
      trusted: TRUSTED,
      logs: [
        transfer(WETH, OTHER, BORROW_ROUTER, 10n),
        transfer(USDC, OTHER, BORROW_ROUTER, 20n),
        eventLog(lpVaultAbi, "FeesCollected", { positionKey: KEY, recipient: BORROW_ROUTER, amount0: 10n, amount1: 20n }, LP_VAULT),
      ],
    })
    expect(action.kind).toBe("collect-fees")
    expect(action.amounts).toEqual([
      { source: { token: WETH }, amount: 10n },
      { source: { token: USDC }, amount: 20n },
    ])
  })
})

describe("decodeReceiptAction: Swap", () => {
  it("picks the viewer's trade out of a CoW settlement a solver sent", () => {
    const trade = (owner: Address, sellAmount: bigint) =>
      eventLog(COW, "Trade", { owner, sellToken: WETH, buyToken: USDC, sellAmount, buyAmount: 3_000n, feeAmount: 0n, orderUid: "0x01" }, COW_SETTLEMENT)
    const action = decodeReceiptAction({
      tx: { from: SOLVER, to: COW_SETTLEMENT, input: "0x13d79a0b" },
      trusted: TRUSTED,
      viewer: WALLET,
      logs: [trade(OTHER, 5n), trade(WALLET, 10n ** 18n)],
    })
    expect(action).toMatchObject({
      kind: "swap",
      wallet: WALLET,
      amounts: [
        { source: { token: WETH }, amount: 10n ** 18n },
        { source: { token: USDC }, amount: 3_000n },
      ],
      market: { kind: "venue", name: "CoW Protocol" },
    })
  })

  it("reads an EthFlow order placed with ETH as an order still to fill", () => {
    const action = decodeReceiptAction({
      tx: { from: WALLET, to: COW_ETH_FLOW, input: "0x322bba21" },
      trusted: TRUSTED,
      logs: [
        eventLog(COW, "OrderPlacement", { sender: WALLET, order: { sellToken: WETH, buyToken: USDC, receiver: WALLET, sellAmount: 10n ** 17n, buyAmount: 290n } }, COW_ETH_FLOW),
      ],
    })
    expect(action).toMatchObject({
      kind: "swap",
      orderOnly: true,
      amounts: [
        { source: { token: NATIVE_TOKEN }, amount: 10n ** 17n },
        { source: { token: USDC }, amount: 290n },
      ],
    })
  })
})

describe("decodeReceiptAction: trust", () => {
  it("keeps Avana-looking events from another contract a plain transaction", () => {
    const action = decodeReceiptAction({
      tx: { from: WALLET, to: OTHER, input: "0x12345678" },
      trusted: TRUSTED,
      logs: [
        eventLog(aaveV4SpokeAbi, "Supply", { reserveId: 3n, caller: OTHER, user: WALLET, suppliedAmount: 10n ** 30n }, OTHER),
        feePaid(OTHER, avanaActionRouterAbi, "supply", USDC, 1n),
      ],
    })
    expect(action).toEqual({ kind: "transaction", wallet: WALLET, amounts: [], market: null, fees: [], nft: null })
  })

  it("names a reverted router call from its calldata, with no amounts", () => {
    const action = decodeReceiptAction({ tx: borrowTx("borrow"), trusted: TRUSTED, logs: [] })
    expect(action).toMatchObject({ kind: "borrow", amounts: [], fees: [] })
  })

  it("reads nothing as an Avana action before the routers are known", () => {
    expect(decodeReceiptAction({ tx: borrowTx("borrow"), trusted: { routers: [] }, logs: [] }).kind).toBe("transaction")
  })
})

describe("decodeReceiptAction: Uniswap swap", () => {
  const UNIVERSAL_ROUTER: Address = "0x8000000000000000000000000000000000000001"
  const swapTx: ReceiptTx = { from: WALLET, to: UNIVERSAL_ROUTER, input: "0x3593564c" }

  it("reads a token-for-token swap as a swap, sold then received", () => {
    const action = decodeReceiptAction({
      tx: swapTx,
      trusted: TRUSTED,
      logs: [transfer(USDC, WALLET, OTHER, 10_000_000n), transfer(GHO, OTHER, WALLET, 9_990_000_000_000_000_000n)],
    })
    expect(action.kind).toBe("swap")
    expect(action.amounts).toEqual([
      { source: { token: USDC }, amount: 10_000_000n },
      { source: { token: GHO }, amount: 9_990_000_000_000_000_000n },
    ])
  })

  it("leaves a plain transfer as a transaction", () => {
    const action = decodeReceiptAction({ tx: swapTx, trusted: TRUSTED, logs: [transfer(USDC, WALLET, OTHER, 1n)] })
    expect(action.kind).not.toBe("swap")
  })
})
