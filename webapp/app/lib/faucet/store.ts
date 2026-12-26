import "server-only"
import { ConvexHttpClient } from "convex/browser"
import type { Address } from "viem"
import type { ChainKey } from "@/app/lib/chains"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { LpManifest } from "./lp-mint"

export interface StoredGrant {
  readonly chainId: number
  readonly chain: string
  readonly wallet: string
  readonly grantedAt: number
  readonly steps: readonly { readonly step: string; readonly detail: string; readonly txHash?: string; readonly failed?: boolean }[]
}

export interface QueueJob {
  readonly id: string
  readonly wallet: string
  readonly stage: number
  readonly lines?: readonly string[]
}

export interface QueuePart {
  readonly id: string
  readonly steps: readonly { readonly step: string; readonly detail: string; readonly failed?: boolean; readonly kept?: boolean }[]
  readonly next?: readonly string[]
}

export interface QueueTx {
  readonly hash: string
  readonly nonce: number
}

export type JoinResult = { readonly state: "queued" | "full" | "none" } | { readonly state: "done"; readonly record: StoredGrant }

export type LeaseResult =
  | { readonly state: "busy" }
  | { readonly state: "leased"; readonly jobs: readonly QueueJob[] }
  | { readonly state: "resume"; readonly txs: readonly QueueTx[] }

export interface QueueView {
  readonly record: StoredGrant | null
  readonly granted: boolean
  readonly jobs: readonly {
    readonly lane: number
    readonly lines?: readonly string[]
    readonly leasedUntil: number
    readonly txHash?: string
    readonly sending?: readonly string[]
    readonly next?: readonly string[]
  }[]
}

export interface StockReport {
  readonly ethLeft: number
  readonly tokenLeft: number
  readonly token: string
  readonly wallet: string
}

export interface FaucetQueue {
  join(chainId: number, request: { chain: ChainKey; wallet: Address; lanes: number; gas: boolean; network?: string; lines?: readonly string[] }): Promise<JoinResult>
  view(chainId: number, wallet: Address): Promise<QueueView>
  /** `hold`: the lane only, no job and never a lapsed lease's transactions (a pool rebalance). */
  lease(chainId: number, lane: number, leaseId: string, take: number, options?: { hold?: boolean }): Promise<LeaseResult>
  sent(chainId: number, lane: number, leaseId: string, tx: { hash: string; nonce: number; jobs: readonly QueuePart[] }): Promise<{ readonly ok: boolean }>
  settle(chainId: number, lane: number, leaseId: string, hash: string): Promise<{ readonly ok: boolean }>
  release(chainId: number, lane: number, leaseId: string, how: { failed: readonly QueuePart[]; tried: boolean; keep: boolean }): Promise<{ readonly ok: boolean }>
  report(chainId: number, stock: StockReport): Promise<void>
  recorded(wallet: Address, chainId?: number): Promise<StoredGrant[]>
}

const partsOf = (parts: readonly QueuePart[]) =>
  parts.map((part) => ({ id: part.id as Id<"faucetJobs">, steps: part.steps.map((s) => ({ ...s })), ...(part.next ? { next: [...part.next] } : {}) }))

/** The queue through the server's Convex client and CONVEX_FAUCET_SECRET, which Convex requires of every faucet function. */
export function convexFaucetQueue(client: ConvexHttpClient, secret: string): FaucetQueue & { manifest(chainId: number): Promise<LpManifest | null> } {
  const queue = api.faucetQueue
  return {
    join: (chainId, { lines, network, ...rest }) =>
      client.mutation(queue.join, { secret, chainId, ...rest, ...(network ? { network } : {}), ...(lines ? { lines: [...lines] } : {}) }, { skipQueue: true }),
    view: (chainId, wallet) => client.query(queue.view, { secret, chainId, wallet }),
    lease: (chainId, lane, leaseId, take, options) =>
      client.mutation(queue.lease, { secret, chainId, lane, leaseId, take, ...(options?.hold ? { hold: true } : {}) }, { skipQueue: true }),
    sent: (chainId, lane, leaseId, tx) => client.mutation(queue.sent, { secret, chainId, lane, leaseId, hash: tx.hash, nonce: tx.nonce, jobs: partsOf(tx.jobs) }, { skipQueue: true }),
    settle: (chainId, lane, leaseId, hash) => client.mutation(queue.settle, { secret, chainId, lane, leaseId, hash }, { skipQueue: true }),
    release: (chainId, lane, leaseId, how) =>
      client.mutation(queue.release, { secret, chainId, lane, leaseId, failed: partsOf(how.failed), tried: how.tried, keep: how.keep }, { skipQueue: true }),
    report: async (chainId, stock) => {
      await client.mutation(queue.report, { secret, chainId, ...stock }, { skipQueue: true })
    },
    recorded: (wallet, chainId) => client.query(api.faucetGrants.recorded, { secret, wallet, ...(chainId !== undefined ? { chainId } : {}) }),
    manifest: (chainId) => client.query(api.faucetGrants.chainManifest, { secret, chainId }),
  }
}
