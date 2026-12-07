import "server-only"
import { getAddress, isAddress, type Address } from "viem"
import { CHAIN_KEYS, type ChainKey } from "@/app/lib/chains"
import { runGrant, StepFailed, type ChainGrantOptions, type GrantStep } from "./grant"

/**
 * One grant per (chain, wallet): the first request claims the grant in Convex, runs it and records the result; a later
 * request returns the recorded grant. A chain runs one grant at a time (the claim is refused while another grant on the
 * chain holds the lock), so two requests for one wallet cannot both fund it and the faucet wallet's nonces never race.
 * A request that finds the chain busy waits for it, up to `busyWaitMs`. `grantAll` grants a wallet on every configured
 * chain in one idempotent call (the app's single onboarding button): each chain once, a repeat returns the records.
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

export type ClaimResult = { readonly state: "done"; readonly record: StoredGrant } | { readonly state: "busy" } | { readonly state: "claimed" }

export type GrantOutcome =
  | { readonly status: "done"; readonly steps: readonly GrantStep[] }
  | { readonly status: "failed"; readonly error: string; readonly failedStep?: string; readonly steps: readonly GrantStep[] }

/** The grant records and the chain lock (Convex's faucetGrants; store.ts). */
export interface GrantStore {
  claim(chainId: number, chain: ChainKey, wallet: Address, claimId: string): Promise<ClaimResult>
  finish(chainId: number, wallet: Address, claimId: string, outcome: GrantOutcome): Promise<void>
  recorded(wallet: Address, chainId?: number): Promise<StoredGrant[]>
}

export type GrantResult =
  | { readonly ok: true; readonly record: GrantRecord; readonly existing: boolean }
  | { readonly ok: false; readonly status: 400 | 409 | 500 | 503; readonly error: string; readonly failedStep?: string }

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
    detail: s.detail,
    ...(s.txHash ? { txHash: s.txHash as `0x${string}` } : {}),
    ...(s.failed ? { failed: true as const } : {}),
  })),
})

export class Faucet {
  private readonly busyWaitMs: number
  private readonly pollMs: number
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
    this.sleep = settings.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = settings.now ?? Date.now
    this.claimId = settings.claimId ?? (() => crypto.randomUUID())
    this.log = settings.log ?? ((message) => console.error(message))
  }

  /** The chains this faucet grants on, in a fixed order. */
  chains(): ChainKey[] {
    return CHAIN_KEYS.filter((c) => this.options[c] !== undefined)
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
  async grantAll(wallet: string): Promise<AllGrantsResult> {
    if (!isAddress(wallet)) return { status: 400, wallet, grants: [], failed: [], error: "wallet is not an address" }
    const address = getAddress(wallet)
    const results = await Promise.all(this.chains().map(async (chain) => ({ chain, result: await this.grant(chain, address) })))
    const grants = results.flatMap(({ result }) => (result.ok ? [result.record] : []))
    const failed = results.flatMap(({ chain, result }) =>
      result.ok ? [] : [{ chain, status: result.status, error: result.error, ...(result.failedStep ? { failedStep: result.failedStep } : {}) }],
    )
    const status = failed.length ? 500 : results.some(({ result }) => result.ok && !result.existing) ? 201 : 200
    return { status, wallet: address, grants, failed }
  }

  async grant(chain: string, wallet: string): Promise<GrantResult> {
    if (!(CHAIN_KEYS as readonly string[]).includes(chain)) return { ok: false, status: 400, error: `unknown chain ${chain}` }
    const key = chain as ChainKey
    if (!isAddress(wallet)) return { ok: false, status: 400, error: "wallet is not an address" }
    const options = this.options[key]
    if (!options) return { ok: false, status: 400, error: `chain ${chain} is not configured` }
    const address = getAddress(wallet)
    const claimId = this.claimId()
    const deadline = this.now() + this.busyWaitMs

    for (;;) {
      let claim: ClaimResult
      try {
        claim = await this.store.claim(options.chainId, key, address, claimId)
      } catch (error) {
        this.log(`faucet: claim ${chain} ${address} failed: ${error instanceof Error ? error.message : String(error)}`)
        return { ok: false, status: 503, error: "the grant store is unavailable" }
      }
      if (claim.state === "done") return { ok: true, record: recordOf(key, claim.record), existing: true }
      if (claim.state === "claimed") break
      if (this.now() >= deadline) return { ok: false, status: 503, error: "the faucet is busy: try again shortly" }
      await this.sleep(this.pollMs)
    }

    let steps: GrantStep[]
    try {
      steps = await runGrant(options, address)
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
}
