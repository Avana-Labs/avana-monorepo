/**
 * The in-process sandbox backend: runs the engine's queries, mutations and actions against
 * the in-memory database as the sandbox wallet, executes scheduled follow-up work, and tells
 * subscribers when data changed so live queries re-run.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ActionCtx, MutationCtx, QueryCtx, RegisteredFunction } from "../_generated/server"
import { getFunctionName } from "../_generated/api"
import { MemoryDatabase } from "./db"
import { resolveEngineFunction } from "./registry"

export type ExternalResolver = (path: string, args: Record<string, unknown>) => Promise<unknown> | undefined

export class SandboxEngine {
  private listeners = new Set<(mutation: string) => void>()
  private pendingJobs: Array<{ delayMs: number; path: string; args: Record<string, unknown> }> = []
  private mutationDepth = 0
  private chain: Promise<unknown> = Promise.resolve()
  version = 0

  constructor(
    readonly db: MemoryDatabase,
    readonly wallet: string,
    private readonly external: ExternalResolver = () => undefined,
  ) {}

  /** `listener` hears the path of each mutation that wrote something. */
  subscribe(listener: (mutation: string) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(mutation: string) {
    this.version++
    for (const listener of [...this.listeners]) listener(mutation)
  }

  private auth = {
    getUserIdentity: async () => ({
      subject: this.wallet,
      tokenIdentifier: `sandbox|${this.wallet}`,
      issuer: "sandbox",
    }),
  }

  private scheduler = {
    runAfter: async (delayMs: number, ref: unknown, args: Record<string, unknown> = {}) => {
      this.pendingJobs.push({ delayMs, path: getFunctionName(ref), args })
      return `job-${this.pendingJobs.length}`
    },
    runAt: async (timestamp: number, ref: unknown, args: Record<string, unknown> = {}) => {
      this.pendingJobs.push({ delayMs: Math.max(0, timestamp - Date.now()), path: getFunctionName(ref), args })
      return `job-${this.pendingJobs.length}`
    },
  }

  private resolve(path: string): RegisteredFunction | null {
    return resolveEngineFunction(path)
  }

  private queryCtx(): QueryCtx {
    return { db: this.db.writer(), auth: this.auth, runQuery: (ref, args) => this.runQuery(ref, args as any) }
  }

  private mutationCtx(): MutationCtx {
    return {
      db: this.db.writer(),
      auth: this.auth,
      scheduler: this.scheduler,
      runQuery: (ref, args) => this.runQuery(ref, args as any),
      runMutation: (ref, args) => this.runMutationInner(getFunctionName(ref), (args ?? {}) as any),
    }
  }

  private actionCtx(): ActionCtx {
    return {
      auth: this.auth,
      scheduler: this.scheduler,
      runQuery: (ref, args) => this.runQuery(ref, args as any),
      runMutation: (ref, args) => this.runMutation(ref, args as any),
      runAction: (ref, args) => this.runAction(ref, args as any),
    }
  }

  /** True when the path is served by the engine (vs. the static market snapshot). */
  handles(path: string) {
    return this.resolve(path) !== null
  }

  async runQuery(ref: unknown, args: Record<string, unknown> = {}): Promise<any> {
    const path = typeof ref === "string" ? ref : getFunctionName(ref)
    const fn = this.resolve(path)
    if (!fn) {
      const external = this.external(path, args)
      if (external !== undefined) return external
      throw new Error(`Sandbox has no query ${path}`)
    }
    return structuredClone(await fn.handler(this.queryCtx(), args))
  }

  private async runMutationInner(path: string, args: Record<string, unknown>) {
    const fn = this.resolve(path)
    if (!fn) throw new Error(`Sandbox has no mutation ${path}`)
    this.mutationDepth++
    try {
      return await this.db.transaction(() => fn.handler(this.mutationCtx(), args))
    } finally {
      this.mutationDepth--
    }
  }

  /** Mutations run one at a time (like the backend's serializable transactions). */
  runMutation(ref: unknown, args: Record<string, unknown> = {}): Promise<any> {
    const path = typeof ref === "string" ? ref : getFunctionName(ref)
    const run = async () => {
      const jobsBefore = this.pendingJobs.length
      const writesBefore = this.db.writes
      try {
        const result = await this.runMutationInner(path, args)
        if (this.db.writes !== writesBefore) this.notify(path)
        this.flushJobs()
        return structuredClone(result)
      } catch (error) {
        this.pendingJobs.length = jobsBefore
        throw error
      }
    }
    const next = this.chain.then(run, run)
    this.chain = next.catch(() => undefined)
    return next
  }

  async runAction(ref: unknown, args: Record<string, unknown> = {}): Promise<any> {
    const path = typeof ref === "string" ? ref : getFunctionName(ref)
    const fn = this.resolve(path)
    if (!fn) throw new Error(`Sandbox has no action ${path}`)
    return fn.handler(this.actionCtx(), args)
  }

  private flushJobs() {
    const jobs = this.pendingJobs.splice(0)
    for (const job of jobs) {
      setTimeout(() => {
        const fn = this.resolve(job.path)
        if (!fn) return
        const run = fn.kind === "action" ? this.runAction(job.path, job.args) : this.runMutation(job.path, job.args)
        run.catch((error) => console.warn(`[sandbox] scheduled ${job.path} failed`, error))
      }, job.delayMs)
    }
  }
}
