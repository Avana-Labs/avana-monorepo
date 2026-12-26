import "server-only"
import {
  concatHex,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  numberToHex,
  parseAbi,
  toHex,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
  type PublicClient,
} from "viem"
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts"
import type { Rpc } from "./chain"
import { retryingRpc, sendRawWithRetry, withRetry } from "./retry"

/**
 * The faucet's sending wallets on one chain. Wallet 0 is the faucet wallet: it holds the stock and sends the ETH. The
 * others, whose keys are derived from its key, send tokens and LPs side by side; they hold no stock of their own and
 * draw each batch from the faucet wallet's by allowance, so nothing has to be split or refilled between them.
 *
 * Every one is delegated (EIP-7702) to a batch executor that only the wallet itself may call, so one transaction carries
 * many wallets' funds. A delegated wallet may have one transaction in flight: its nonce is always the mined count.
 */

/** Solady's BasicEOABatchExecutor, at the same address on every chain. It takes calls only from the wallet itself. */
export const BATCH_EXECUTOR: Address = "0x00000000BEBEDB7C30ee418158e26E31a5A8f3E2"
/** One batch with no signature: the executor then requires the wallet itself as the caller. */
const BATCH_MODE = `0x01${"00".repeat(31)}` as Hex
/** The most gas one transaction may ask for (EIP-7825). */
export const TX_GAS_CAP = 16_777_216n

const EXECUTOR = parseAbi(["function execute(bytes32 mode, bytes executionData) payable"])

export interface Call {
  readonly to: Address
  readonly data?: Hex
  readonly value?: bigint
}

export const batchData = (calls: readonly Call[]): Hex =>
  encodeFunctionData({
    abi: EXECUTOR,
    functionName: "execute",
    args: [
      BATCH_MODE,
      encodeAbiParameters(
        [{ type: "tuple[]", components: [{ type: "address", name: "to" }, { type: "uint256", name: "value" }, { type: "bytes", name: "data" }] }],
        [calls.map((call) => ({ to: call.to, value: call.value ?? 0n, data: call.data ?? "0x" }))],
      ),
    ],
  })

/**
 * The faucet's fees. Sepolia's base fee can sit near zero and climb for minutes: with the usual 1.2 times the base fee
 * and the node's own tip (2 wei) a mint priced itself out and stayed "Waiting for a block". Twice the base
 * fee plus a tip, with floors a test network never makes dear.
 */
const MIN_TIP_WEI = 50_000_000n
const MIN_MAX_FEE_WEI = 300_000_000n
/** Times a transaction's fee may be raised, a quarter each: a node takes a replacement only from a tenth more. */
export const MAX_RAISES = 5
const raised = (fee: bigint, raise: number) => (fee * 5n ** BigInt(raise)) / 4n ** BigInt(raise)
const FEES_FOR_MS = 12_000

/** The fees a transaction signed now offers. */
export function faucetFees(baseFee: bigint, tip: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const maxPriorityFeePerGas = tip > MIN_TIP_WEI ? tip : MIN_TIP_WEI
  const twice = baseFee * 2n + maxPriorityFeePerGas
  return { maxPriorityFeePerGas, maxFeePerGas: twice > MIN_MAX_FEE_WEI ? twice : MIN_MAX_FEE_WEI }
}

/** The faucet's wallets as its workers use them. `lane` 0 is the faucet wallet. */
export interface FaucetWallets {
  /** How many wallets send tokens and LPs (lanes 1 and up). */
  readonly lanes: number
  address(lane: number): Address
  /** The next nonce, mined transactions only: a second transaction on it replaces the first. */
  nonce(lane: number): Promise<number>
  /** The next nonce after the transactions still in flight too: a new transaction never takes one of their nonces. */
  pendingNonce?(lane: number): Promise<number>
  delegated(lane: number): Promise<boolean>
  /** The ETH a wallet must hold to send a full batch now, and to raise its fee every time: a node asks for all of it. */
  mostCost(): Promise<bigint>
  /** The gas of a batch, or the revert it would end in. */
  estimate(lane: number, calls: readonly Call[]): Promise<bigint>
  /** Signs a batch; nothing is sent. `delegate`: wallets this transaction also delegates. `raise`: fee steps up. */
  sign(lane: number, tx: { calls: readonly Call[]; nonce: number; gas: bigint; raise?: number; delegate?: readonly number[] }): Promise<{ hash: Hex; raw: Hex }>
  broadcast(raw: Hex): Promise<void>
  /** How a transaction ended; null while no block has it. */
  receipt(hash: Hex): Promise<"success" | "reverted" | null>
}

export function faucetWallets(client: PublicClient, chainId: number, key: Hex, lanes: number): FaucetWallets {
  const rpc = retryingRpc(client as Rpc)
  const accounts = new Map<number, PrivateKeyAccount>()
  const account = (lane: number) => {
    let found = accounts.get(lane)
    if (!found) {
      found = privateKeyToAccount(lane === 0 ? key : keccak256(concatHex([key, toHex("avana faucet lane"), numberToHex(lane, { size: 4 })])))
      accounts.set(lane, found)
    }
    return found
  }
  let fees: { at: number; value: Promise<ReturnType<typeof faucetFees>> } | null = null
  const feesNow = () => {
    if (!fees || Date.now() - fees.at > FEES_FOR_MS) {
      const value = Promise.all([
        rpc.request({ method: "eth_getBlockByNumber", params: ["latest", false] }) as Promise<{ baseFeePerGas?: Hex }>,
        rpc.request({ method: "eth_maxPriorityFeePerGas" }).catch(() => "0x0") as Promise<Hex>,
      ]).then(([block, tip]) => faucetFees(BigInt(block.baseFeePerGas ?? "0x0"), BigInt(tip)))
      fees = { at: Date.now(), value }
      value.catch(() => (fees = null))
    }
    return fees.value
  }
  const wallets: FaucetWallets = {
    lanes,
    address: (lane) => account(lane).address,
    nonce: async (lane) => Number(BigInt((await rpc.request({ method: "eth_getTransactionCount", params: [account(lane).address, "latest"] })) as Hex)),
    pendingNonce: async (lane) => Number(BigInt((await rpc.request({ method: "eth_getTransactionCount", params: [account(lane).address, "pending"] })) as Hex)),
    delegated: async (lane) => {
      const code = (await rpc.request({ method: "eth_getCode", params: [account(lane).address, "latest"] })) as Hex
      return code.toLowerCase() === `0xef0100${BATCH_EXECUTOR.slice(2).toLowerCase()}`
    },
    mostCost: async () => TX_GAS_CAP * raised((await feesNow()).maxFeePerGas, MAX_RAISES - 1),
    estimate: async (lane, calls) => {
      const from = account(lane).address
      return BigInt((await rpc.request({ method: "eth_estimateGas", params: [{ from, to: from, data: batchData(calls) }] })) as Hex)
    },
    sign: async (lane, { calls, nonce, gas, raise = 0, delegate = [] }) => {
      const signer = account(lane)
      const price = await feesNow()
      const body = {
        chainId,
        to: signer.address,
        data: batchData(calls),
        nonce,
        gas,
        maxFeePerGas: raised(price.maxFeePerGas, raise),
        maxPriorityFeePerGas: raised(price.maxPriorityFeePerGas, raise),
      }
      const authorizationList = await Promise.all(
        delegate.map(async (other) =>
          // The sender's own nonce is used up by this transaction before its authorization is read.
          account(other).signAuthorization({ contractAddress: BATCH_EXECUTOR, chainId, nonce: other === lane ? nonce + 1 : await wallets.nonce(other) }),
        ),
      )
      const raw = authorizationList.length > 0 ? await signer.signTransaction({ ...body, type: "eip7702", authorizationList }) : await signer.signTransaction({ ...body, type: "eip1559" })
      return { hash: keccak256(raw), raw }
    },
    broadcast: async (raw) => {
      await sendRawWithRetry(client as Rpc, raw)
    },
    receipt: async (hash) => {
      try {
        return (await withRetry(() => client.getTransactionReceipt({ hash }))).status
      } catch (error) {
        if (error instanceof TransactionReceiptNotFoundError) return null
        throw error
      }
    },
  }
  return wallets
}
