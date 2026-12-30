import "server-only"
import { getAddress, isAddress, type Address } from "viem"
import { CHAIN_KEYS, type ChainKey } from "@/app/lib/chains"
import { GRANT_REASONS, isGrantLine, plainGrantReason } from "@/app/lib/onboarding/grant-lines"
import { ChainRefused } from "./chain"
import { marketLpLine, type ChainGrantOptions, type GrantLines, type GrantProgress, type GrantStep } from "./grant"
import type { RebalanceLane } from "./rebalance"
import { readStock, type FaucetStock } from "./stock"
import type { FaucetQueue, JoinResult, QueueView, StoredGrant } from "./store"
import { Worker } from "./worker"

/** One grant per (chain, wallet). A repeat returns the record, after sending the lines that failed; what arrived is never sent twice. */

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

export interface AllGrantsResult {
  readonly status: 200 | 201 | 400 | 500
  readonly wallet: string
  readonly grants: readonly GrantRecord[]
  readonly failed: readonly { readonly chain: ChainKey; readonly status: number; readonly error: string; readonly failedStep?: string }[]
  readonly error?: string
}

export interface FaucetOptions {
  readonly runMs?: number
  readonly workMs?: number
  readonly pollMs?: number
  readonly receiptMs?: number
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
  readonly id?: () => string
  readonly log?: (message: string) => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const recordOf = (chain: ChainKey, stored: StoredGrant): GrantRecord => ({
  chain,
  wallet: getAddress(stored.wallet),
  grantedAt: new Date(stored.grantedAt).toISOString(),
  steps: stored.steps.map((s) => ({
    step: s.step,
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
  private readonly id: () => string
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
    this.id = settings.id ?? (() => crypto.randomUUID())
    const worker = { now: this.now, sleep: this.sleep, id: this.id, log: this.log, receiptMs: settings.receiptMs }
    for (const chain of this.chains()) this.workers.set(chain, new Worker(options[chain]!, queue, worker))
  }

  chains(): ChainKey[] {
    return CHAIN_KEYS.filter((c) => this.options[c] !== undefined)
  }

  /** The chain's reads and wallets, for the pool rebalance (rebalance.ts). */
  chainOptions(chain: ChainKey): ChainGrantOptions | null {
    return this.options[chain] ?? null
  }

  /**
   * Lane 0 of the chain's queue, the faucet wallet's own, for a rebalance run: no grant is sent from it while held.
   * `until`: when the request running it must be done; the grants that waited are sent until then at most.
   */
  rebalanceLane(chain: ChainKey, { until }: { until?: number } = {}): RebalanceLane | null {
    const options = this.options[chain]
    if (!options) return null
    const leaseId = this.id()
    const release = () => this.queue.release(options.chainId, 0, leaseId, { failed: [], tried: false, keep: false })
    return {
      // The lane alone: the grants queued on it stay queued and go out after the run.
      hold: async () => {
        const lease = await this.queue.lease(options.chainId, 0, leaseId, 1, { hold: true })
        if (lease.state === "leased") return
        if (lease.state !== "busy") await release().catch(() => undefined)
        throw new Error("a grant is being sent from the faucet wallet: run again in a minute")
      },
      sent: async (tx) => {
        if (!(await this.queue.sent(options.chainId, 0, leaseId, { ...tx, jobs: [] })).ok) throw new Error("the faucet wallet's lane was taken: run again in a minute")
      },
      // The grants that waited for the run go out now.
      release: async () => {
        await release()
        void this.workers.get(chain)?.drive(0, Math.min(this.now() + this.workMs, until ?? Number.POSITIVE_INFINITY))
      },
    }
  }

  async stock(chain: ChainKey): Promise<FaucetStock | null> {
    const options = this.options[chain]
    return options ? readStock(options) : null
  }

  async lookup(chain: ChainKey, wallet: string): Promise<GrantRecord | null> {
    const options = this.options[chain]
    if (!options || !isAddress(wallet)) return null
    const [stored] = await this.queue.recorded(getAddress(wallet), options.chainId)
    return stored ? recordOf(chain, stored) : null
  }

  async lookupAll(wallet: string): Promise<GrantRecord[]> {
    if (!isAddress(wallet)) return []
    const stored = await this.queue.recorded(getAddress(wallet))
    return this.chains().flatMap((chain) => {
      const found = stored.find((s) => s.chainId === this.options[chain]!.chainId)
      return found ? [recordOf(chain, found)] : []
    })
  }

  async idle(): Promise<void> {
    await Promise.all([...this.workers.values()].map((worker) => worker.idle()))
  }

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
    const waiting = view.jobs.flatMap((job) => job.lines ?? shares.first)
    const record = recordOf(key, view.record)
    const steps = [...record.steps.filter((s) => !waiting.includes(s.step)), ...waiting.map((step) => ({ step, detail: GRANT_REASONS.time, failed: true as const }))]
    // One line, no alarm: the app asks for the missing lines again in the background.
    const missing = steps.filter((s) => s.failed && isGrantLine(s.step)).map((s) => s.step)
    if (missing.length > 0) this.log(`faucet: ${key} ${address} still missing ${missing.length} (${missing.join(", ")}); the app asks again`)
    return { ok: true, record: { ...record, steps }, existing: before.granted }
  }

  /** Follows a wallet's jobs until none is left or the request's time is up, working their lanes when nobody does, and tells each line's news once: named, sent with its hash, then arrived or failed. */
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
      // Past its work time this server takes no new batch, and nobody else works these lanes: the app asks again now, and its next request does. A crowd that came in together would otherwise wait out this one's time with it.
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
