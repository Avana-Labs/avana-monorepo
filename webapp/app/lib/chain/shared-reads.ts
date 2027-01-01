import type { Address, PublicClient } from "viem"
import { chainProgress, subscribeChainProgress } from "@/app/lib/routers/wallet-steps"
import { hasChainRpc, loadChainPublicClient, loadedReadClients } from "./chain-rpc"
import { everyWhileInUse } from "./visible-interval"

/**
 * One reader per chain for everything a page shows about a wallet.
 *
 * Borrow, Loop, Lend, the wallet's tokens and its LP NFTs each read the chain on their own timers and events, and asked
 * for the same accounts and balances up to 38 times around one action. They now read through one SNAPSHOT: a block and
 * the answers already given at it. The same read at the same block is asked once, whoever asks, and every figure on the
 * page is of one block. A new snapshot starts only:
 *
 * - when an action is mined: at the action's own block, so the figures include it (no guessing with later re-reads);
 * - when the page asks for fresh figures (a retry, test funds, a swap filled elsewhere);
 * - once a minute while someone uses the page. An idle or hidden tab reads nothing; the first touch after that does.
 *
 * Quotes, simulations and sends do not come through here: they read the chain's latest state themselves.
 */

/** A page in use reads again this often. */
export const REFRESH_MS = 60_000
/** Calls for fresh figures this close together are one refresh: the sessions each ask when one action confirms. */
const SAME_REFRESH_MS = 3_000
/** Fresh figures asked for without a block (a swap filled elsewhere): read once more when the next block is in. */
const NEXT_BLOCK_MS = 13_000
/** Waits before a read is asked again of a node that does not have the snapshot's block yet. */
const BEHIND_RETRY_MS = [700, 1_500, 3_000] as const

type ReadArgs = { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }

/** What the page's wallet readers need from a chain, answered from one snapshot. */
export type SharedReader = {
  readContract(args: ReadArgs): Promise<unknown>
  getBalance(args: { address: Address }): Promise<bigint>
  getLogs: PublicClient["getLogs"]
  getBlockNumber(): Promise<bigint>
}

type Snapshot = {
  startedAt: number
  /** Started by a request for fresh figures, not by age: a second request right after it is the same refresh. */
  requested: boolean
  /** The snapshot is at a mined action's block. */
  mined: boolean
  block: () => Promise<bigint>
  answers: Map<string, Promise<unknown>>
}

const snapshots = new Map<number, Snapshot>()
/** Answers that never change once a contract is deployed: read once a visit, not once a snapshot. */
const CONSTANT_READS = new Set(["decimals", "symbol", "POSITION_MANAGER", "POOL_MANAGER", "POSITIONS", "NFPM", "ORACLE", "generationCount", "generation"])
const constants = new Map<string, Promise<unknown>>()
/** The newest block seen per chain: a node that lags never takes the page back in time. */
const newest = new Map<number, bigint>()

const text = (value: unknown) => JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? `${v}n` : v))

/** The read's identity: the same call declared in two ABIs is one read when both decode it alike. */
function keyOf({ address, abi, functionName, args = [] }: ReadArgs): string {
  const item = (abi as readonly { type?: string; name?: string; inputs?: readonly unknown[]; outputs?: readonly unknown[] }[]).find(
    (entry) => entry.type === "function" && entry.name === functionName && (entry.inputs?.length ?? 0) === args.length,
  )
  const shape = (item?.outputs ?? []).map((output) => {
    const { type, components } = output as { type?: string; components?: unknown }
    return components ? [type, components] : type
  })
  return `${address.toLowerCase()}:${functionName}:${text(args).toLowerCase()}:${text(shape)}`
}

/** Whether a node refused a read because it does not have the block yet (load-balanced nodes trail each other). */
export function isBehind(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; current && depth < 6; depth++) {
    const { message, details, cause } = current as { message?: string; details?: string; cause?: unknown }
    if (/header not found|unknown block|block not found|block .{0,80}(not found|not available|does not exist)|after last accepted block/i.test(`${details ?? ""} ${message ?? ""}`)) return true
    current = cause
  }
  return false
}

/** Whether a contract refused a read (its account or price is broken), rather than the network failing to ask it. */
export function isRefusal(error: unknown): boolean {
  // A refusal comes from a read, which loaded the read client's code first.
  return loadedReadClients()?.isReadRefusal?.(error) ?? false
}

/** The chain's read client, its code loaded on the first read; the chain has an RPC (`hasChainRpc`). */
async function readClient(chainId: number): Promise<PublicClient> {
  const client = await loadChainPublicClient(chainId)
  if (!client) throw new Error("RPC unavailable for this chain.")
  return client
}

async function patiently<T>(read: () => Promise<T>): Promise<T> {
  for (const wait of BEHIND_RETRY_MS) {
    try {
      return await read()
    } catch (error) {
      if (!isBehind(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  return read()
}

function startSnapshot(chainId: number, options: { requested?: boolean; minedAt?: bigint } = {}): Snapshot {
  const { minedAt } = options
  if (minedAt !== undefined && minedAt > (newest.get(chainId) ?? 0n)) newest.set(chainId, minedAt)
  let block: Promise<bigint> | null = null
  const snapshot: Snapshot = {
    startedAt: Date.now(),
    requested: Boolean(options.requested) || minedAt !== undefined,
    mined: minedAt !== undefined,
    // Asked for with the first read, so a snapshot nobody reads costs nothing.
    block: () =>
      (block ??= (minedAt !== undefined ? Promise.resolve(minedAt) : readClient(chainId).then((client) => client.getBlockNumber({ cacheTime: 0 }))).then(
        (head) => {
          const known = newest.get(chainId) ?? 0n
          const at = head > known ? head : known
          newest.set(chainId, at)
          return at
        },
        (error: unknown) => {
          block = null
          throw error
        },
      )),
    answers: new Map(),
  }
  snapshots.set(chainId, snapshot)
  return snapshot
}

/**
 * The chain's reader at the current snapshot, or null when the chain has no RPC. Take it once per pass: every read of
 * the pass is then at one block, even when a new snapshot starts meanwhile.
 */
export function sharedReader(chainId: number): SharedReader | null {
  if (!hasChainRpc(chainId)) return null
  const current = snapshots.get(chainId)
  // While the clock runs it alone retires a snapshot, so a reader that runs again for another reason (new prices from
  // Convex, a page opened) costs no read. A reader with no clock behind it goes by age; a hidden tab keeps what it has.
  const maxAge = !isVisible() || clock ? Infinity : REFRESH_MS
  const snapshot = current && Date.now() - current.startedAt < maxAge ? current : startSnapshot(chainId)

  const once = <T>(key: string, read: (blockNumber: bigint) => Promise<T>, answers = snapshot.answers): Promise<T> => {
    const known = answers.get(key)
    if (known) return known as Promise<T>
    const answer = snapshot.block().then((blockNumber) => patiently(() => read(blockNumber)))
    answers.set(key, answer)
    // A failed read is not an answer: the next reader asks again.
    answer.catch(() => answers.delete(key))
    return answer
  }

  return {
    readContract: ({ address, abi, functionName, args }) => {
      const call = { address, abi, functionName, args }
      const read = async (blockNumber: bigint) =>
        (await readClient(chainId)).readContract({ ...call, blockNumber } as Parameters<PublicClient["readContract"]>[0])
      return CONSTANT_READS.has(functionName) ? once(`${chainId}:${keyOf(call)}`, read, constants) : once(keyOf(call), read)
    },
    getBalance: ({ address }) =>
      once(`balance:${address.toLowerCase()}`, async (blockNumber) => (await readClient(chainId)).getBalance({ address, blockNumber })),
    getLogs: ((args: { address?: Address; event?: { name?: string }; args?: unknown; fromBlock?: bigint; toBlock?: bigint }) =>
      once(`logs:${text([args.address, args.event?.name, args.args, args.fromBlock, args.toBlock]).toLowerCase()}`, (blockNumber) =>
        readClient(chainId).then((client) => client.getLogs({ ...args, toBlock: args.toBlock ?? blockNumber } as never)),
      )) as unknown as PublicClient["getLogs"],
    getBlockNumber: () => snapshot.block(),
  }
}

let catchUp: ReturnType<typeof setTimeout> | undefined

/**
 * Starts a new snapshot on every chain read so far: what is asked next is read again. Called by each session's refresh
 * when an action confirms, so calls within {@link SAME_REFRESH_MS} count as one. Without a mined block to read at, a
 * node may still answer from before the change, so every reader runs once more a block later.
 */
export function startFreshReads(): void {
  const now = Date.now()
  let blind = snapshots.size === 0
  for (const [chainId, snapshot] of [...snapshots]) {
    if (snapshot.requested && now - snapshot.startedAt < SAME_REFRESH_MS) {
      if (!snapshot.mined) blind = true
      continue
    }
    if (!hasChainRpc(chainId)) continue
    startSnapshot(chainId, { requested: true })
    blind = true
  }
  clock?.ticked()
  if (!blind) return
  clearTimeout(catchUp)
  catchUp = setTimeout(() => {
    if (readers.size > 0 && isVisible()) refreshAll()
  }, NEXT_BLOCK_MS)
}

/** Reads from now on include the block an action was mined in; the same block twice starts nothing. */
export function readFromBlock(chainId: number, block: bigint): void {
  const current = snapshots.get(chainId)
  if (!hasChainRpc(chainId) || (current?.mined && block <= (newest.get(chainId) ?? 0n))) return
  startSnapshot(chainId, { minedAt: block })
  clock?.ticked()
  clearTimeout(catchUp)
}

const minedListeners = new Set<() => void>()
let seenBlock: string | null = null
let stopProgress: (() => void) | null = null

/**
 * Calls `read` once when one of this wallet's transactions is mined, with the shared reader already at its block. The
 * steps before it (asked, sent) change no balance, so they read nothing.
 */
export function onActionMined(read: () => void): () => void {
  minedListeners.add(read)
  stopProgress ??= subscribeChainProgress(() => {
    const { hash, block, chainId } = chainProgress()
    if (block === undefined || block === null) return
    const id = `${hash ?? ""}:${block}`
    if (id === seenBlock) return
    seenBlock = id
    const chains = chainId === undefined ? [...snapshots.keys()] : [chainId]
    for (const chain of chains) readFromBlock(chain, BigInt(block))
    for (const listener of [...minedListeners]) listener()
  })
  return () => {
    minedListeners.delete(read)
    if (minedListeners.size > 0) return
    stopProgress?.()
    stopProgress = null
  }
}

const readers = new Set<() => void>()
let clock: ReturnType<typeof everyWhileInUse> | null = null

const isVisible = () => typeof document === "undefined" || document.visibilityState === "visible"

/** A new snapshot, then every reader on the page: their reads leave together and share it. */
function refreshAll() {
  clock?.ticked()
  for (const [chainId] of [...snapshots]) {
    if (hasChainRpc(chainId)) startSnapshot(chainId)
  }
  for (const read of [...readers]) read()
}

/**
 * Runs `read` on the page's one refresh clock: every {@link REFRESH_MS} while someone uses the page, never while nobody
 * does or the tab is hidden, and at once on the way back when the figures are over a minute old. It does not run it now:
 * a reader reads by itself when it mounts.
 */
export function onReadsDue(read: () => void): () => void {
  readers.add(read)
  clock ??= everyWhileInUse(refreshAll, REFRESH_MS)
  return () => {
    readers.delete(read)
    if (readers.size > 0) return
    clock?.stop()
    clock = null
    clearTimeout(catchUp)
  }
}

/** Waits after the first, second and later failures in a row. */
const RETRY_MS = [4_000, 10_000, 30_000] as const
const MAX_RETRIES = 6

/** Re-runs a failed read a few times, further apart each time, then leaves it to the clock. */
export function createRetry(read: () => void) {
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    failed() {
      clearTimeout(timer)
      if (failures >= MAX_RETRIES) return
      const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]!
      failures++
      timer = setTimeout(() => {
        if (isVisible()) read()
      }, wait)
    },
    worked() {
      failures = 0
      clearTimeout(timer)
    },
    stop: () => clearTimeout(timer),
  }
}

/** Tests only: forget every snapshot and block seen. */
export function resetSharedReads() {
  snapshots.clear()
  constants.clear()
  newest.clear()
  clearTimeout(catchUp)
  seenBlock = null
}
