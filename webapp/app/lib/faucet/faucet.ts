import "server-only"
import { getAddress, isAddress, type Address } from "viem"
import { CHAIN_KEYS, type ChainKey } from "@/app/lib/chains"
import { GRANT_REASONS, isGrantLine, plainGrantReason } from "@/app/lib/onboarding/grant-lines"
import { ChainRefused } from "./chain"
import { marketLpLine, type ChainGrantOptions, type GrantLines, type GrantProgress, type GrantStep } from "./grant"
import { readStock, type FaucetStock } from "./stock"
import type { FaucetQueue, JoinResult, QueueView, StoredGrant } from "./store"
import { Worker } from "./worker"

/**
 * One grant per (chain, wallet). A request joins the faucet's queue in Convex, then follows its wallet's jobs until they
 * are done; meanwhile it works the lanes its jobs are in (worker.ts) whenever nobody else does, for everyone in them. So
 * a crowd is served side by side, and a request that is gone leaves its wallet in the queue for the others' workers.
 *
 * A repeat returns the record, after sending the lines that failed; what arrived is never sent twice. A request answers
 * within `runMs`: lines still in the queue then read "Not sent yet", and the app asks again. `grantAll` grants a wallet
 * on every configured chain in one idempotent call. ETH is given once, with the grant: there is no refill.
 */

/** A grant as the route answers it. */
export interface GrantRecord {
  readonly chain: ChainKey
  readonly wallet: string
  readonly grantedAt: string
  readonly steps: readonly GrantStep[]
}

export type LpResult =
  | { readonly ok: true; readonly txHash?: string }
  | { readonly ok: false; readonly status: 400 | 409 | 500 | 503; readonly error: string }

export type GrantResult =
  | { readonly ok: true; readonly record: GrantRecord; readonly existing: boolean }
  | { readonly ok: false; readonly status: 400 | 409 | 429 | 500 | 503; readonly error: string; readonly failedStep?: string }

/** The answer of a grant on every configured chain: 201 when one chain granted now, 200 when every chain had its
 * grant already, 500 when a chain failed (its grant is retried by the next call), 400 for a bad wallet. */
export interface AllGrantsResult {
  readonly status: 200 | 201 | 400 | 500
  readonly wallet: string
  readonly grants: readonly GrantRecord[]
  readonly failed: readonly { readonly chain: ChainKey; readonly status: number; readonly error: string; readonly failedStep?: string }[]
  readonly error?: string
}

export interface FaucetOptions {
  /** How long a request follows its wallet, and until when the workers it started take new batches: under the route's 300 s. */
  readonly runMs?: number
  readonly workMs?: number
  /** How often a request asks where its wallet stands: often at first, then less, for the crowd's sake. */
  readonly pollMs?: number
  readonly receiptMs?: number
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
  readonly id?: () => string
  /** Where a failure's cause goes; the answer carries its plain reason only. */
  readonly log?: (message: string) => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const recordOf = (chain: ChainKey, stored: StoredGrant): GrantRecord => ({
  chain,
  wallet: getAddress(stored.wallet),
  grantedAt: new Date(stored.grantedAt).toISOString(),
  steps: stored.steps.map((s) => ({
    step: s.step,
    // A record from before may hold a raw error; the answer names its plain reason.
    detail: s.failed ? plainGrantReason(s.detail) : s.detail,
    ...(s.txHash ? { txHash: s.txHash as `0x${string}` } : {}),
    ...(s.failed ? { failed: true as const } : {}),
  })),
})

export class Faucet {
  private readonly runMs: number
  private readonly workMs: number
  private readonly pollMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly workers = new Map<ChainKey, Worker>()

  constructor(
    private readonly options: Readonly<Partial<Record<ChainKey, ChainGrantOptions>>>,
    private readonly queue: FaucetQueue,
    settings: FaucetOptions = {},
  ) {
    this.runMs = settings.runMs ?? 270_000
    this.workMs = settings.workMs ?? 200_000
    this.pollMs = settings.pollMs ?? 1_500
    this.sleep = settings.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = settings.now ?? Date.now
    const log = settings.log ?? ((message: string) => console.error(message))
    // An RPC error names its URL, which holds the endpoint's key.
    this.log = (message) => log(message.replace(/\bhttps?:\/\/\S+/g, "<rpc>"))
    const worker = { now: this.now, sleep: this.sleep, id: settings.id ?? (() => crypto.randomUUID()), log: this.log, receiptMs: settings.receiptMs }
    for (const chain of this.chains()) this.workers.set(chain, new Worker(options[chain]!, queue, worker))
  }

  /** The chains this faucet grants on, in a fixed order. */
  chains(): ChainKey[] {
    return CHAIN_KEYS.filter((c) => this.options[c] !== undefined)
  }

  /** What the faucet wallet can still pay on one chain (the low-balance alert), or null when it has no faucet there. */
  async stock(chain: ChainKey): Promise<FaucetStock | null> {
    const options = this.options[chain]
    return options ? readStock(options) : null
  }

  /** The recorded grant of a wallet on one chain, or null. */
  async lookup(chain: ChainKey, wallet: string): Promise<GrantRecord | null> {
    const options = this.options[chain]
    if (!options || !isAddress(wallet)) return null
    const [stored] = await this.queue.recorded(getAddress(wallet), options.chainId)
    return stored ? recordOf(chain, stored) : null
  }

  /** The recorded grants of a wallet on every configured chain. */
  async lookupAll(wallet: string): Promise<GrantRecord[]> {
    if (!isAddress(wallet)) return []
    const stored = await this.queue.recorded(getAddress(wallet))
    return this.chains().flatMap((chain) => {
      const found = stored.find((s) => s.chainId === this.options[chain]!.chainId)
      return found ? [recordOf(chain, found)] : []
    })
  }

  /** Settles once the lanes this server works are done: the route keeps the function up for it after it answered. */
  async idle(): Promise<void> {
    await Promise.all([...this.workers.values()].map((worker) => worker.idle()))
  }

  /** Grants `wallet` on every configured chain, each chain once; the chains run side by side. */
  async grantAll(wallet: string, network?: string): Promise<AllGrantsResult> {
    if (!isAddress(wallet)) return { status: 400, wallet, grants: [], failed: [], error: "wallet is not an address" }
    const address = getAddress(wallet)
    const results = await Promise.all(this.chains().map(async (chain) => ({ chain, result: await this.grant(chain, address, undefined, network) })))
    const grants = results.flatMap(({ result }) => (result.ok ? [result.record] : []))
    const failed = results.flatMap(({ chain, result }) =>
      result.ok ? [] : [{ chain, status: result.status, error: result.error, ...(result.failedStep ? { failedStep: result.failedStep } : {}) }],
    )
    const status = failed.length ? 500 : results.some(({ result }) => result.ok && !result.existing) ? 201 : 200
    return { status, wallet: address, grants, failed }
  }

  /** The chain and wallet a request names, or its refusal. */
  private target(chain: string, wallet: string): { key: ChainKey; options: ChainGrantOptions; address: Address } | { ok: false; status: 400; error: string } {
    if (!(CHAIN_KEYS as readonly string[]).includes(chain)) return { ok: false, status: 400, error: `unknown chain ${chain}` }
    const key = chain as ChainKey
    if (!isAddress(wallet)) return { ok: false, status: 400, error: "wallet is not an address" }
    const options = this.options[key]
    return options ? { key, options, address: getAddress(wallet) } : { ok: false, status: 400, error: `chain ${chain} is not configured` }
  }

  async grant(chain: string, wallet: string, onProgress?: (event: GrantProgress) => void, network?: string): Promise<GrantResult> {
    const target = this.target(chain, wallet)
    if ("ok" in target) return target
    const { key, options, address } = target
    const startedAt = this.now()
    let lines: GrantLines
    try {
      // The right chain and a listed deployment come first: nobody waits in a queue that cannot be served.
      lines = await this.workers.get(key)!.lines()
    } catch (error) {
      this.log(`faucet: ${chain} cannot grant: ${messageOf(error)}`)
      const failedStep = error instanceof ChainRefused ? "check chain" : "manifest"
      return { ok: false, status: failedStep === "check chain" ? 409 : 500, error: `grant step "${failedStep}" failed`, failedStep }
    }
    const gas = Number(options.gasEth) > 0
    let joined: JoinResult
    let before: QueueView
    try {
      joined = await this.queue.join(options.chainId, { chain: key, wallet: address, lanes: options.wallets.lanes, gas, ...(network ? { network } : {}) })
      if (joined.state === "done") return { ok: true, record: recordOf(key, joined.record), existing: true }
      if (joined.state !== "queued") return { ok: false, status: 429, error: "this network has had its test funds for today", failedStep: "network" }
      before = await this.queue.view(options.chainId, address)
    } catch (error) {
      this.log(`faucet: ${chain} ${address} could not join: ${messageOf(error)}`)
      return { ok: false, status: 503, error: "the grant store is unavailable" }
    }
    const shares = lines.shares(address)
    const named = before.granted ? before.jobs.flatMap((job) => job.lines ?? []) : [...(gas ? ["gas"] : []), ...shares.first, ...shares.rest]
    const view = await this.follow(key, address, before, startedAt, named, onProgress)
    if (!view.granted || !view.record) return { ok: false, status: 503, error: "the faucet is busy: try again shortly" }
    // What is still in the queue is on its way: the app asks for it again.
    const waiting = view.jobs.flatMap((job) => job.lines ?? shares.first)
    const record = recordOf(key, view.record)
    const steps = [...record.steps.filter((s) => !waiting.includes(s.step)), ...waiting.map((step) => ({ step, detail: GRANT_REASONS.time, failed: true as const }))]
    return { ok: true, record: { ...record, steps }, existing: before.granted }
  }

  /**
   * Follows a wallet's jobs until none is left or the request's time is up, working their lanes when nobody does, and
   * tells each line's news once: named, sent with its hash, then arrived or failed.
   */
  private async follow(chain: ChainKey, wallet: Address, first: QueueView, startedAt: number, named: readonly string[], onProgress?: (event: GrantProgress) => void): Promise<QueueView> {
    const { chainId } = this.options[chain]!
    const worker = this.workers.get(chain)!
    const told = new Map<string, string>()
    const tell = (event: GrantProgress) => {
      const text = `${event.phase}:${event.txHash ?? ""}`
      if (told.get(event.line) === text) return
      told.set(event.line, text)
      try {
        onProgress?.(event)
      } catch {
        // A closed stream never stops the grant.
      }
    }
    const read = (view: QueueView) => {
      for (const s of view.record?.steps ?? []) {
        if (!isGrantLine(s.step)) continue
        if (!s.failed) tell({ line: s.step, phase: "confirmed", ...(s.txHash ? { txHash: s.txHash } : {}) })
        else if (!view.jobs.some((job) => job.lines?.includes(s.step))) tell({ line: s.step, phase: "failed", reason: plainGrantReason(s.detail) })
      }
      for (const job of view.jobs) for (const line of job.sending ?? []) tell({ line, phase: "sent", txHash: job.txHash })
    }
    read(first)
    for (const line of named) if (!told.has(line)) tell({ line, phase: "queued" })
    let view = first
    for (let asks = 0; view.jobs.length > 0 && this.now() - startedAt < this.runMs; asks++) {
      const free = view.jobs.filter((job) => job.leasedUntil <= this.now())
      // Past its work time this server takes no new batch, and nobody else works these lanes: the app asks again now, and
      // its next request does. A crowd that came in together would otherwise wait out this one's time with it.
      if (this.now() - startedAt >= this.workMs) {
        if (free.length > 0) break
      } else for (const lane of new Set(free.map((job) => job.lane))) void worker.drive(lane, startedAt + this.workMs)
      await this.sleep(this.pollMs * (asks < 20 ? 1 : asks < 60 ? 2 : 4))
      try {
        view = await this.queue.view(chainId, wallet)
      } catch (error) {
        this.log(`faucet: ${chain} ${wallet} could not be read: ${messageOf(error)}`)
        continue
      }
      read(view)
    }
    return view
  }

  /**
   * "Get LP": mints the wallet one LP of one listed market (`ref` = `<integrationId>-<marketId>`), for a granted wallet
   * whose grant covered other pools, so no Pledge or Loop card ends on "No LP yet". Recorded with the grant's lines.
   */
  async grantLp(chain: string, wallet: string, ref: string): Promise<LpResult> {
    if (!/^\d+-\d+$/.test(ref)) return { ok: false, status: 400, error: "unknown market" }
    const target = this.target(chain, wallet)
    if ("ok" in target) return target
    const { key, options, address } = target
    const startedAt = this.now()
    const name = marketLpLine(ref)
    let view: QueueView
    try {
      const joined = await this.queue.join(options.chainId, { chain: key, wallet: address, lanes: options.wallets.lanes, gas: false, lines: [name] })
      if (joined.state === "none") return { ok: false, status: 409, error: "enter the testnet first" }
      view = await this.queue.view(options.chainId, address)
    } catch (error) {
      this.log(`faucet: LP ${ref} ${chain} ${address} could not join: ${messageOf(error)}`)
      return { ok: false, status: 503, error: "the grant store is unavailable" }
    }
    view = await this.follow(key, address, view, startedAt, [])
    if (view.jobs.some((job) => job.lines?.includes(name))) return { ok: false, status: 503, error: "the faucet is busy: try again shortly" }
    const line = view.record?.steps.find((s) => s.step === name)
    if (!line || line.failed) return { ok: false, status: 500, error: "the LP could not be minted: try again" }
    return { ok: true, ...(line.txHash ? { txHash: line.txHash } : {}) }
  }
}
