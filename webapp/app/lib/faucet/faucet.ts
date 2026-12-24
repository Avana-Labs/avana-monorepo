import "server-only"
import { getAddress, isAddress, type Address } from "viem"
import { CHAIN_KEYS, type ChainKey } from "@/app/lib/chains"
import { isGrantLine, plainGrantReason } from "@/app/lib/onboarding/grant-lines"
import { failedLines, marketLpLine, mergeSteps, runGrant, StepFailed, topUpGas, type ChainGrantOptions, type GrantProgress, type GrantStep } from "./grant"
import { GAS_REFILL_BELOW_ETH, GAS_REFILL_EVERY_MS } from "./grants"
import { readStock, type FaucetStock } from "./stock"

/**
 * One grant per (chain, wallet): the first request claims the grant in Convex, runs it and records the result; a later
 * request returns the recorded grant. A chain runs one grant at a time (the claim is refused while another grant on the
 * chain holds the lock), so two requests for one wallet cannot both fund it and the faucet wallet's nonces never race.
 * A request that finds the chain busy waits for it, up to `busyWaitMs`. `grantAll` grants a wallet on every configured
 * chain in one idempotent call (the app's single onboarding button): each chain once, a repeat returns the records.
 * A repeat on a record with failed lines (a busy RPC, 8 Dec 2026) re-runs those lines only, under the same lock, and
 * records the merged steps; the grant stays recorded whatever the re-run does, so nothing is sent twice. A request ends
 * within `runMs`: the lines there was no time for are recorded as failed, for the next one.
 * `refillGas` is "Get gas": a granted wallet below GAS_REFILL_BELOW_ETH is topped back up, once a day.
 */

/** A grant as the route answers it. */
export interface GrantRecord {
  readonly chain: ChainKey
  readonly wallet: string
  readonly grantedAt: string
  readonly steps: readonly GrantStep[]
}

/** A grant as Convex keeps it (`faucetGrants`): `grantedAt` in ms, the wallet lower case. */
export interface StoredGrant {
  readonly chainId: number
  readonly chain: string
  readonly wallet: string
  readonly grantedAt: number
  readonly steps: readonly { readonly step: string; readonly detail: string; readonly txHash?: string; readonly failed?: boolean }[]
}

export type ClaimResult = { readonly state: "done"; readonly record: StoredGrant } | { readonly state: "busy" } | { readonly state: "full" } | { readonly state: "claimed" }

/** A recorded grant claimed again: to re-run its failed lines, or to refill its gas. */
export type ReclaimResult =
  | { readonly state: "claimed"; readonly record: StoredGrant }
  | { readonly state: "busy" }
  | { readonly state: "none" }
  | { readonly state: "wait"; readonly until: number }

export type GasResult =
  | { readonly ok: true; readonly refilled: boolean; readonly txHash?: string }
  | { readonly ok: false; readonly status: 400 | 409 | 429 | 500 | 503; readonly error: string; readonly retryAt?: string }

export type LpResult =
  | { readonly ok: true; readonly txHash?: string }
  | { readonly ok: false; readonly status: 400 | 409 | 500 | 503; readonly error: string }

export type GrantOutcome =
  | { readonly status: "done"; readonly steps: readonly GrantStep[] }
  | { readonly status: "failed"; readonly error: string; readonly failedStep?: string; readonly steps: readonly GrantStep[] }

/** The grant records and the chain lock (Convex's faucetGrants; store.ts). */
export interface GrantStore {
  /** "full": the wallet is new and `network` (the caller's) had its new wallets of the day. */
  claim(chainId: number, chain: ChainKey, wallet: Address, claimId: string, network?: string): Promise<ClaimResult>
  finish(chainId: number, wallet: Address, claimId: string, outcome: GrantOutcome): Promise<void>
  recorded(wallet: Address, chainId?: number): Promise<StoredGrant[]>
  /**
   * Claims a recorded grant again under the chain's lock: "lines" when it has failed lines to re-run, "lp" to add the
   * LP of one market, "gas" for a refill no sooner than `everyMs` after the last one. A store without it never re-runs.
   */
  reclaim?(chainId: number, wallet: Address, claimId: string, kind: "lines" | "lp" | "gas", everyMs: number): Promise<ReclaimResult>
  /** Releases a re-claimed grant, recorded with `steps`; `gasRefilled` starts the refill's wait. */
  refinish?(chainId: number, wallet: Address, claimId: string, steps: readonly GrantStep[], gasRefilled: boolean): Promise<void>
}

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
  /** How long a request waits for a busy chain before it answers 503. */
  readonly busyWaitMs?: number
  /** How often a waiting request asks again. */
  readonly pollMs?: number
  /** How long a request may take in all, waiting for the chain included: under the route's 300 s. */
  readonly runMs?: number
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
  readonly claimId?: () => string
  /** Where a failed grant's cause goes; the answer names the failed step only. */
  readonly log?: (message: string) => void
}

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
  private readonly busyWaitMs: number
  private readonly pollMs: number
  private readonly runMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly claimId: () => string
  private readonly log: (message: string) => void

  constructor(
    private readonly options: Readonly<Partial<Record<ChainKey, ChainGrantOptions>>>,
    private readonly store: GrantStore,
    settings: FaucetOptions = {},
  ) {
    this.busyWaitMs = settings.busyWaitMs ?? 150_000
    this.pollMs = settings.pollMs ?? 3_000
    this.runMs = settings.runMs ?? 280_000
    this.sleep = settings.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = settings.now ?? Date.now
    this.claimId = settings.claimId ?? (() => crypto.randomUUID())
    const log = settings.log ?? ((message: string) => console.error(message))
    // An RPC error names its URL, which holds the endpoint's key.
    this.log = (message) => log(message.replace(/\bhttps?:\/\/\S+/g, "<rpc>"))
  }

  /** A chain's options for one request that started at `startedAt`. */
  private runOptions(options: ChainGrantOptions, startedAt: number): ChainGrantOptions {
    return { ...options, deadline: startedAt + this.runMs, now: this.now, log: this.log }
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
    const [stored] = await this.store.recorded(getAddress(wallet), options.chainId)
    return stored ? recordOf(chain, stored) : null
  }

  /** The recorded grants of a wallet on every configured chain. */
  async lookupAll(wallet: string): Promise<GrantRecord[]> {
    if (!isAddress(wallet)) return []
    const stored = await this.store.recorded(getAddress(wallet))
    return this.chains().flatMap((chain) => {
      const found = stored.find((s) => s.chainId === this.options[chain]!.chainId)
      return found ? [recordOf(chain, found)] : []
    })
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

  async grant(chain: string, wallet: string, onProgress?: (event: GrantProgress) => void, network?: string): Promise<GrantResult> {
    if (!(CHAIN_KEYS as readonly string[]).includes(chain)) return { ok: false, status: 400, error: `unknown chain ${chain}` }
    const key = chain as ChainKey
    if (!isAddress(wallet)) return { ok: false, status: 400, error: "wallet is not an address" }
    const options = this.options[key]
    if (!options) return { ok: false, status: 400, error: `chain ${chain} is not configured` }
    const address = getAddress(wallet)
    const claimId = this.claimId()
    const startedAt = this.now()
    const deadline = startedAt + this.busyWaitMs

    for (;;) {
      let claim: ClaimResult
      try {
        claim = await this.store.claim(options.chainId, key, address, claimId, network)
      } catch (error) {
        this.log(`faucet: claim ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
        return { ok: false, status: 503, error: "the grant store is unavailable" }
      }
      if (claim.state === "done") {
        const record = await this.rerunFailedLines(key, this.runOptions(options, startedAt), address, claim.record, onProgress)
        return { ok: true, record: recordOf(key, record), existing: true }
      }
      if (claim.state === "claimed") break
      if (claim.state === "full") return { ok: false, status: 429, error: "this network has had its test funds for today", failedStep: "network" }
      if (this.now() >= deadline) return { ok: false, status: 503, error: "the faucet is busy: try again shortly" }
      await this.sleep(this.pollMs)
    }

    let steps: GrantStep[]
    try {
      steps = await runGrant(this.runOptions(options, startedAt), address, undefined, onProgress)
    } catch (error) {
      // The cause goes to the server's log; the answer names the step only.
      this.log(`faucet: grant ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
      const failedStep = error instanceof StepFailed ? error.step : undefined
      await this.store
        .finish(options.chainId, address, claimId, {
          status: "failed",
          error: failedStep ? `grant step "${failedStep}" failed` : "grant failed",
          ...(failedStep ? { failedStep } : {}),
          steps: error instanceof StepFailed ? error.done : [],
        })
        .catch(() => undefined)
      if (failedStep) return { ok: false, status: failedStep === "check chain" ? 409 : 500, error: `grant step "${failedStep}" failed`, failedStep }
      return { ok: false, status: 500, error: "grant failed" }
    }
    // The funds are sent: record the grant, asking again on a store error, so the wallet is never funded twice.
    for (let attempt = 1; ; attempt++) {
      try {
        await this.store.finish(options.chainId, address, claimId, { status: "done", steps })
        break
      } catch (error) {
        if (attempt >= 3) {
          this.log(`faucet: recording ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
          break
        }
        await this.sleep(this.pollMs)
      }
    }
    return { ok: true, record: { chain: key, wallet: address, grantedAt: new Date(this.now()).toISOString(), steps }, existing: false }
  }

  /** Holds the chain's lock for a recorded grant, waiting while the chain is busy, up to `busyWaitMs`. */
  private async reclaim(options: ChainGrantOptions, wallet: Address, claimId: string, kind: "lines" | "lp" | "gas"): Promise<ReclaimResult> {
    const deadline = this.now() + this.busyWaitMs
    for (;;) {
      const claim = await this.store.reclaim!(options.chainId, wallet, claimId, kind, GAS_REFILL_EVERY_MS)
      if (claim.state !== "busy" || this.now() >= deadline) return claim
      await this.sleep(this.pollMs)
    }
  }

  /**
   * Re-runs the failed lines of a recorded grant and records the merged steps. The record stays a granted one whatever
   * happens: a re-run that fails keeps the lines failed, for the next try. The lines that arrived before are reported as
   * received first, so the card's list keeps them (S7-05).
   */
  private async rerunFailedLines(
    chain: ChainKey,
    options: ChainGrantOptions,
    wallet: Address,
    record: StoredGrant,
    onProgress?: (event: GrantProgress) => void,
  ): Promise<StoredGrant> {
    const lines = failedLines(record.steps)
    if (lines.length === 0 || !this.store.reclaim || !this.store.refinish) return record
    for (const step of recordOf(chain, record).steps) {
      if (step.failed || !isGrantLine(step.step)) continue
      try {
        onProgress?.({ line: step.step, phase: "confirmed", ...(step.txHash ? { txHash: step.txHash } : {}) })
      } catch {
        // A closed stream never stops the re-run.
      }
    }
    const claimId = this.claimId()
    let claim: ReclaimResult
    try {
      claim = await this.reclaim(options, wallet, claimId, "lines")
    } catch (error) {
      this.log(`faucet: reclaim ${chain} ${wallet} failed: ${error instanceof Error ? error.message : String(error)}`)
      return record
    }
    if (claim.state !== "claimed") return record
    const recorded = recordOf(chain, claim.record).steps
    let rerun: readonly GrantStep[]
    try {
      rerun = await runGrant(options, wallet, { lines: failedLines(recorded), recorded }, onProgress)
    } catch (error) {
      this.log(`faucet: re-run ${chain} ${wallet} failed: ${error instanceof Error ? error.message : String(error)}`)
      rerun = error instanceof StepFailed ? error.done : []
    }
    const steps = mergeSteps(recorded, rerun)
    for (let attempt = 1; ; attempt++) {
      try {
        await this.store.refinish(options.chainId, wallet, claimId, steps, false)
        break
      } catch (error) {
        if (attempt >= 3) {
          this.log(`faucet: recording ${chain} ${wallet} re-run failed: ${error instanceof Error ? error.message : String(error)}`)
          break
        }
        await this.sleep(this.pollMs)
      }
    }
    return { ...claim.record, steps }
  }

  /**
   * "Get LP": mints the wallet one LP of one listed market (`ref` = `<integrationId>-<marketId>`), for a granted wallet
   * whose grant covered other pools, so no Pledge or Loop card ends on "No LP yet". Recorded with the grant's lines.
   */
  async grantLp(chain: string, wallet: string, ref: string): Promise<LpResult> {
    if (!(CHAIN_KEYS as readonly string[]).includes(chain)) return { ok: false, status: 400, error: `unknown chain ${chain}` }
    if (!/^\d+-\d+$/.test(ref)) return { ok: false, status: 400, error: "unknown market" }
    const key = chain as ChainKey
    if (!isAddress(wallet)) return { ok: false, status: 400, error: "wallet is not an address" }
    const options = this.options[key]
    if (!options) return { ok: false, status: 400, error: `chain ${chain} is not configured` }
    if (!this.store.reclaim || !this.store.refinish) return { ok: false, status: 503, error: "LP grants are off" }
    const address = getAddress(wallet)
    const claimId = this.claimId()
    const startedAt = this.now()
    let claim: ReclaimResult
    try {
      claim = await this.reclaim(options, address, claimId, "lp")
    } catch (error) {
      this.log(`faucet: LP claim ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false, status: 503, error: "the grant store is unavailable" }
    }
    if (claim.state === "none") return { ok: false, status: 409, error: "enter the testnet first" }
    if (claim.state !== "claimed") return { ok: false, status: 503, error: "the faucet is busy: try again shortly" }
    const recorded = recordOf(key, claim.record).steps
    const name = marketLpLine(ref)
    let rerun: readonly GrantStep[]
    try {
      rerun = await runGrant(this.runOptions(options, startedAt), address, { lines: [name], recorded })
    } catch (error) {
      this.log(`faucet: LP ${ref} ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
      rerun = error instanceof StepFailed ? error.done : []
    }
    await this.store.refinish(options.chainId, address, claimId, mergeSteps(recorded, rerun), false).catch((error: unknown) => {
      this.log(`faucet: recording ${chain} ${address} LP failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    const line = rerun.find((s) => s.step === name)
    if (!line || line.failed) return { ok: false, status: 500, error: "the LP could not be minted: try again" }
    return { ok: true, ...(line.txHash ? { txHash: line.txHash } : {}) }
  }

  /**
   * "Get gas": tops a granted wallet holding less than GAS_REFILL_BELOW_ETH back up to the chain's gas amount, once per
   * GAS_REFILL_EVERY_MS. A wallet holding enough gets nothing and keeps its refill.
   */
  async refillGas(chain: string, wallet: string): Promise<GasResult> {
    if (!(CHAIN_KEYS as readonly string[]).includes(chain)) return { ok: false, status: 400, error: `unknown chain ${chain}` }
    const key = chain as ChainKey
    if (!isAddress(wallet)) return { ok: false, status: 400, error: "wallet is not an address" }
    const options = this.options[key]
    if (!options) return { ok: false, status: 400, error: `chain ${chain} is not configured` }
    if (!this.store.reclaim || !this.store.refinish) return { ok: false, status: 503, error: "gas refills are off" }
    const address = getAddress(wallet)
    const claimId = this.claimId()
    let claim: ReclaimResult
    try {
      claim = await this.reclaim(options, address, claimId, "gas")
    } catch (error) {
      this.log(`faucet: gas claim ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false, status: 503, error: "the grant store is unavailable" }
    }
    if (claim.state === "none") return { ok: false, status: 409, error: "enter the testnet first" }
    if (claim.state === "busy") return { ok: false, status: 503, error: "the faucet is busy: try again shortly" }
    if (claim.state === "wait") return { ok: false, status: 429, error: "one gas refill a day", retryAt: new Date(claim.until).toISOString() }
    const steps = recordOf(key, claim.record).steps
    let result: GasResult
    let refilled = false
    try {
      const step = await topUpGas(options, address, GAS_REFILL_BELOW_ETH, options.gasEth)
      refilled = step !== null
      result = { ok: true, refilled, ...(step?.txHash ? { txHash: step.txHash } : {}) }
    } catch (error) {
      this.log(`faucet: gas refill ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
      result = { ok: false, status: 500, error: "the gas refill failed: try again" }
    }
    await this.store.refinish(options.chainId, address, claimId, steps, refilled).catch((error: unknown) => {
      this.log(`faucet: recording ${chain} ${address} gas refill failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return result
  }
}
