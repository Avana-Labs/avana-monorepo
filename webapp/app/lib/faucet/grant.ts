import "server-only"
import { getAddress, parseEther, parseUnits, type Address, type Hex } from "viem"
import { GRANT_REASONS, isGrantLine, plainGrantReason, stakeLineName, tokenLineName } from "@/app/lib/onboarding/grant-lines"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { checkChain, tokenDecimals, type Rpc } from "./chain"
import type { TokenLine } from "./grants"
import { heldSet, loopDebtSymbol, tokenGroups } from "./held-set"
import { lpRows, mapLimit, planLp, READS_AT_ONCE, rowOfLine, rowOfMarket, type LinePlan, type LpManifest, type LpRow } from "./lp-mint"
import { resolveLine } from "./manifest"
import { onceRpc } from "./retry"
import { stakePlan, stakesOn } from "./stake"
import { TokenSupply } from "./supply"

/** The step name of a one-market LP ("Get LP" on a market's Pledge or Loop card): `Market 3-105 LP`. */
export const marketLpLine = (ref: string) => `Market ${ref} LP`

/** The `<integrationId>-<marketId>` of a one-market LP step, or null. */
export function marketLpRef(name: string): string | null {
  return /^Market (\d+-\d+) LP$/.exec(name)?.[1] ?? null
}

/**
 * How a grant is carried out on a chain: the chain id is checked, then the wallet gets its lines: gas up to the chain's
 * amount, about half of each group of tokens and LPs (held-set.ts, by the wallet's address), and one Umbrella stake.
 * The faucet wallet sends everything (tokens minted or taken from its stock: supply.ts) and signs for nobody else.
 *
 * Every line stands alone: one that cannot be planned, sent or mined in time is recorded as failed with a plain reason
 * and the others go on (S7-03: a v2 LP that could not be minted ended the whole onboarding). Only a grant that could not
 * start (the wrong chain, no deployment, no gas to send) fails as a whole, before anything was sent.
 * No step charges the front-end fee: the faucet is not an app action, and it never calls the app's fee module.
 */

export interface GrantStep {
  readonly step: string
  /** What was sent; for a failed line its plain reason (GRANT_REASONS). */
  readonly detail: string
  /** Transaction hash, for steps that send one. A failed line keeps the hash of a send that was not mined in time. */
  readonly txHash?: Hex
  /** A line that did not arrive; the grant goes on. */
  readonly failed?: true
}

export class StepFailed extends Error {
  constructor(
    readonly step: string,
    readonly done: readonly GrantStep[],
    cause: unknown,
  ) {
    super(`grant step "${step}" failed: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
}

/** The grant's time is up: the line was not sent. */
class OutOfTime extends Error {}

/**
 * The faucet wallet on one chain. Sends take an explicit nonce, so one grant's mints go out together and are
 * confirmed after; a chain runs one grant at a time (the Convex lock), so the nonces never race.
 */
export interface Minter {
  readonly address: Address
  /** The next nonce, pending transactions counted. */
  nonce(): Promise<number>
  /** Signs and sends; returns the transaction hash. */
  send(tx: { readonly to: Address; readonly data?: Hex; readonly value?: bigint; readonly nonce: number }): Promise<Hex>
  /** Waits for the transaction's receipt, up to `timeoutMs`; true when it succeeded, an error when it did not come. */
  confirmed(hash: Hex, timeoutMs: number): Promise<boolean>
  /** Where a transaction sent before stands now; "unknown" when the chain does not have it. */
  status(hash: Hex): Promise<"success" | "reverted" | "pending" | "unknown">
}

export interface ChainGrantOptions {
  readonly rpc: Rpc
  /** The chain id the app runs this chain on: the RPC must report it. */
  readonly chainId: number
  readonly minter: Minter
  /** Native ETH the wallet is topped up to from the faucet wallet, in ETH; "0" gives none. */
  readonly gasEth: string
  readonly tokens: readonly TokenLine[]
  /** The chain's release manifest, read when the grant runs (Convex's deployment row). */
  readonly manifest: () => Promise<LpManifest | null>
  /** The app's Umbrella deployments; the grant stakes in one of its chain. */
  readonly umbrella?: readonly UmbrellaDeployment[]
  /** When the grant must have stopped sending (ms, `now`'s clock), so its record is written before the route ends. */
  readonly deadline?: number
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  /** Where a failed line's raw error goes; the record and the answer carry its plain reason only. */
  readonly log?: (message: string) => void
}

/** How long a grant waits for one transaction's receipt. */
export const RECEIPT_WAIT_MS = 60_000
/** Time kept at the end of a grant for the last receipts. */
const LAST_RECEIPTS_MS = 40_000
/** A round's send is tried again this often, this far apart: a node a block behind still refuses what is mined. */
const SETTLE = { attempts: 3, waitMs: 4_000 }

/** The lines of a recorded grant that failed and are worth another try. "Get test funds" and Retry re-run these. */
export function failedLines(steps: readonly { readonly step: string; readonly failed?: boolean }[]): string[] {
  return steps.filter((s) => s.failed && isGrantLine(s.step)).map((s) => s.step)
}

/**
 * A recorded grant with the lines of a re-run put in place of the old ones, in the record's order; a re-run line the
 * record did not have goes at the end.
 */
export function mergeSteps(recorded: readonly GrantStep[], rerun: readonly GrantStep[]): GrantStep[] {
  const byName = new Map(rerun.filter((s) => s.step !== "check chain").map((s) => [s.step, s]))
  const merged = recorded.map((s) => {
    const next = byName.get(s.step)
    byName.delete(s.step)
    return next ?? s
  })
  return [...merged, ...byName.values()]
}

/** A re-run: the lines to run, and what the record says of them (the hash of a send that was not mined in time). */
export interface GrantRerun {
  readonly lines: readonly string[]
  readonly recorded?: readonly GrantStep[]
}

/**
 * One line of a grant as it happens, for the onboarding card's live list (B1b, 15 Dec Sepolia run: one "Sending your
 * test funds…" line for a minute read as frozen): `queued` for every line first, so the list is whole from the start,
 * then `sending`, `sent` with its hash, then `confirmed` once mined, or `failed` with its plain reason.
 */
export type GrantProgress = { line: string; phase: "queued" | "sending" | "sent" | "confirmed" | "failed"; txHash?: string; reason?: string }

/** One line of the grant: how it is planned, and what the record says of it once done. */
interface GrantLine {
  readonly name: string
  readonly plan: () => Promise<LinePlan>
  /** Who the plan's `needs` are for: the wallet (a token line) or the faucet wallet itself (an LP or a stake). */
  readonly to: Address
}

/** The first plan of a row's pools that works; the first pool's error when none does. */
async function firstPlan(attempts: readonly (() => Promise<LinePlan>)[]): Promise<LinePlan> {
  let reason: unknown = new Error("no market listed for this line")
  for (const [i, attempt] of attempts.entries()) {
    try {
      return await attempt()
    } catch (error) {
      if (i === 0) reason = error
    }
  }
  throw reason
}

/** The lines `wallet` gets: its half of the tokens and LP rows (held-set.ts) and one stake, in the order they are sent. */
export function grantSet(wallet: Address, tokens: readonly TokenLine[], rows: readonly LpRow[]): { tokens: string[]; lps: string[] } {
  const sections = new Map<string, string[]>()
  for (const row of rows) sections.set(row.section, [...(sections.get(row.section) ?? []), row.name])
  const heldRows = new Set([...heldSet(wallet, [...sections].map(([id, items]) => ({ id, items }))).values()].flat())
  const lps = rows.filter((row) => heldRows.has(row.name))
  // USDC pays most fees, and a held Loop LP needs the token its loop borrows.
  const must = ["USDC", ...lps.filter((row) => row.loop).map((row) => loopDebtSymbol(row.pair))]
  const heldTokens = new Set([...heldSet(wallet, tokenGroups(tokens.map((t) => t.symbol), must)).values()].flat())
  return { tokens: tokens.filter((t) => heldTokens.has(t.symbol)).map((t) => t.symbol), lps: lps.map((row) => row.name) }
}

/** Runs a grant, or with `rerun` just the named lines of a recorded one (nothing else is sent, gas included). */
export async function runGrant(
  options: ChainGrantOptions,
  wallet: Address,
  rerun?: GrantRerun,
  onProgress: (event: GrantProgress) => void = () => undefined,
): Promise<GrantStep[]> {
  const report = (event: GrantProgress) => {
    try {
      onProgress(event)
    } catch {
      // A listener that throws (a closed stream) never stops the grant.
    }
  }
  const { minter } = options
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY
  // The lines read the same tokens, feeds and pools: each read is asked once. Balances are read on the plain RPC.
  const rpc = onceRpc(options.rpc)
  const start = async <T,>(name: string, action: () => Promise<T>): Promise<T> => {
    try {
      return await action()
    } catch (error) {
      throw new StepFailed(name, [], error)
    }
  }
  const chainId = await start("check chain", () => checkChain(rpc, options.chainId))
  const manifest = await start("manifest", async () => {
    const m = await options.manifest()
    if (!m) throw new Error(`no deployment of chain ${chainId} in Convex`)
    return m
  })
  const rows = await lpRows(rpc, manifest)
  const supply = new TokenSupply(options.rpc, minter.address)

  const steps = new Map<string, GrantStep>()
  const fail = (name: string, error: unknown, txHash?: Hex) => {
    const raw = error instanceof Error ? error.message : String(error)
    const reason = error instanceof OutOfTime ? GRANT_REASONS.time : plainGrantReason(raw)
    options.log?.(`faucet: ${name} for ${wallet} on ${chainId} failed: ${raw}`)
    steps.set(name, { step: name, detail: reason, ...(txHash ? { txHash } : {}), failed: true })
    report({ line: name, phase: "failed", reason, ...(txHash ? { txHash } : {}) })
  }
  const arrived = (name: string, detail: string, txHash?: Hex) => {
    steps.set(name, { step: name, detail, ...(txHash ? { txHash } : {}) })
    report({ line: name, phase: "confirmed", ...(txHash ? { txHash } : {}) })
  }

  // The lines of this run, by name.
  const tokenLine = (line: TokenLine): GrantLine => ({
    name: tokenLineName(line.symbol),
    to: wallet,
    plan: async () => {
      const token = await resolveLine(rpc, chainId, manifest.external, line)
      const address = getAddress(token.address)
      const decimals = await tokenDecimals(rpc, address)
      const amount = parseUnits(token.amount, decimals)
      return { needs: [{ address, symbol: token.symbol, decimals, amount }], rounds: [], detail: `${token.amount} ${token.symbol} (${amount} units) sent` }
    },
  })
  const lpLine = (name: string): GrantLine => {
    const ref = marketLpRef(name)
    const asked = ref ? rowOfMarket(rows, ref) : undefined
    const row = ref ? asked?.row : rowOfLine(rows, name)
    return {
      name,
      to: minter.address,
      plan: () => firstPlan((row?.pools ?? []).map((pool) => () => planLp(rpc, manifest, pool, minter.address, wallet, asked?.market))),
    }
  }
  const stakes = stakesOn(options.umbrella ?? [], chainId, manifest.external)
  const stakeLine = (symbol: string): GrantLine => ({
    name: stakeLineName(symbol),
    to: minter.address,
    plan: async () => stakePlan(rpc, stakes.find((s) => s.symbol === symbol), minter.address, wallet),
  })
  const gasWei = parseEther(options.gasEth)
  let withGas = gasWei > 0n
  let lines: GrantLine[]
  if (rerun) {
    withGas &&= rerun.lines.includes("gas")
    lines = rerun.lines.flatMap((name) => {
      if (name.endsWith(" LP")) return [lpLine(name)]
      if (name.startsWith("stake ")) return [stakeLine(name.slice("stake ".length))]
      const token = options.tokens.find((t) => tokenLineName(t.symbol) === name)
      return token ? [tokenLine(token)] : []
    })
  } else {
    const held = grantSet(wallet, options.tokens, rows)
    const stake = heldSet(wallet, [{ id: "umbrella", items: stakes.map((s) => s.symbol) }]).get("umbrella")![0]
    lines = [
      ...options.tokens.filter((t) => held.tokens.includes(t.symbol)).map(tokenLine),
      ...held.lps.map(lpLine),
      ...(stake ? [stakeLine(stake)] : []),
    ]
  }
  const order = [...(withGas ? ["gas"] : []), ...lines.map((line) => line.name)]
  for (const line of order) report({ line, phase: "queued" })

  // A line whose earlier send was not mined in time: it may have landed since, and is never sent a second time then.
  for (const before of rerun?.recorded ?? []) {
    if (!before.txHash || !before.failed || !order.includes(before.step)) continue
    const status = await minter.status(before.txHash).catch(() => "pending" as const)
    if (status === "success") arrived(before.step, "sent", before.txHash)
    else if (status === "pending") fail(before.step, "timed out while waiting for transaction", before.txHash)
  }
  const open = lines.filter((line) => !steps.has(line.name))

  let nonce = await start("nonce", () => minter.nonce())
  /** One send at a time, on the next nonce. After an error the nonce is read again: the transaction may have gone out. */
  const send = async (tx: { to: Address; data?: Hex; value?: bigint }, settling = false): Promise<Hex> => {
    for (let attempt = 1; ; attempt++) {
      if (now() > deadline - LAST_RECEIPTS_MS) throw new OutOfTime()
      try {
        const hash = await minter.send({ ...tx, nonce })
        nonce++
        return hash
      } catch (error) {
        nonce = Math.max(nonce, await minter.nonce().catch(() => nonce))
        if (!settling || attempt >= SETTLE.attempts || !/revert/i.test(error instanceof Error ? error.message : String(error))) throw error
        await sleep(SETTLE.waitMs)
      }
    }
  }
  const mined = async (hash: Hex) => {
    const wait = Math.max(1_000, Math.min(RECEIPT_WAIT_MS, deadline - now()))
    if (!(await minter.confirmed(hash, wait))) throw new Error(`transaction ${hash} reverted`)
  }
  /** Follows a line's last transaction to its receipt while the grant goes on. */
  const follows: Promise<void>[] = []
  const follow = (name: string, detail: string, hash: Hex) => {
    report({ line: name, phase: "sent", txHash: hash })
    follows.push(mined(hash).then(() => arrived(name, detail, hash), (error: unknown) => fail(name, error, hash)))
  }

  if (withGas && !steps.has("gas")) {
    await start("gas", async () => {
      const balance = BigInt((await rpc.request({ method: "eth_getBalance", params: [wallet, "latest"] })) as string)
      if (balance >= gasWei) return arrived("gas", `${options.gasEth} ETH already held`)
      report({ line: "gas", phase: "sending" })
      const hash = await send({ to: wallet, value: gasWei - balance })
      follow("gas", `topped up to ${options.gasEth} ETH (${gasWei - balance} wei)`, hash)
    })
  }

  // The token lines are sent first; the LPs and the stake are planned meanwhile, their reads side by side.
  type Planned = { line: GrantLine; plan: LinePlan }
  const planOf = async (line: GrantLine): Promise<Planned | null> => {
    try {
      return { line, plan: await line.plan() }
    } catch (error) {
      fail(line.name, error)
      return null
    }
  }
  const plansOf = (list: readonly GrantLine[]) => mapLimit(list, READS_AT_ONCE, planOf)
  const later = plansOf(open.filter((line) => line.to !== wallet))
  for (const planned of await plansOf(open.filter((line) => line.to === wallet))) {
    if (!planned) continue
    const { line, plan } = planned
    try {
      report({ line: line.name, phase: "sending" })
      const [tx] = await supply.provide(plan.needs, wallet)
      follow(line.name, plan.detail, await send(tx!))
    } catch (error) {
      fail(line.name, error)
    }
  }

  // Every line's next round goes out together, once its last one is mined: most lines have one round (the approvals are
  // made once for good), so thirty LPs take about one block, and a v2 LP's three rounds hold nobody else up.
  const shared = new Map<string, Promise<Hex>>()
  let active: { line: GrantLine; plan: LinePlan; rounds: LinePlan["rounds"]; hashes: Hex[] }[] = []
  for (const planned of await later) {
    if (!planned) continue
    try {
      const supplied = await supply.provide(planned.plan.needs, minter.address)
      const [first = [], ...rest] = planned.plan.rounds
      active.push({ ...planned, rounds: [[...supplied, ...first], ...rest].filter((round) => round.length > 0), hashes: [] })
    } catch (error) {
      fail(planned.line.name, error)
    }
  }
  for (let round = 0; active.length > 0; round++) {
    const ready = await Promise.all(
      active.map(async (entry) => {
        try {
          await Promise.all(entry.hashes.map(mined))
          return entry
        } catch (error) {
          fail(entry.line.name, error)
          return null
        }
      }),
    )
    active = []
    for (const entry of ready) {
      if (!entry) continue
      const { line, plan, rounds } = entry
      const last = round === rounds.length - 1
      try {
        if (round === 0) report({ line: line.name, phase: "sending" })
        const hashes: Hex[] = []
        for (const tx of rounds[round]!) {
          let sent = tx.key ? shared.get(tx.key) : undefined
          if (!sent) {
            sent = send({ to: tx.to, data: tx.data }, round > 0)
            if (tx.key) {
              shared.set(tx.key, sent)
              sent.catch(() => shared.delete(tx.key!))
            }
          }
          hashes.push(await sent)
        }
        if (last) follow(line.name, plan.detail, hashes.at(-1)!)
        else active.push({ ...entry, hashes })
      } catch (error) {
        fail(line.name, error)
      }
    }
  }
  await Promise.all(follows)
  return [{ step: "check chain", detail: `chain ${chainId}` }, ...order.flatMap((name) => steps.get(name) ?? [])]
}

/**
 * The "Get gas" refill: a wallet holding less than `belowEth` is topped back up to `toEth` from the faucet wallet. The
 * chain id is checked first, as for a grant. Returns the step, or null when the wallet holds enough already.
 */
export async function topUpGas(options: ChainGrantOptions, wallet: Address, belowEth: string, toEth: string): Promise<GrantStep | null> {
  const { rpc, minter } = options
  await checkChain(rpc, options.chainId)
  const below = parseEther(belowEth)
  const to = parseEther(toEth)
  const balance = BigInt((await rpc.request({ method: "eth_getBalance", params: [wallet, "latest"] })) as string)
  if (balance >= below || balance >= to) return null
  const hash = await minter.send({ to: wallet, value: to - balance, nonce: await minter.nonce() })
  if (!(await minter.confirmed(hash, RECEIPT_WAIT_MS))) throw new Error(`gas top-up ${hash} reverted`)
  return { step: "gas refill", detail: `topped up to ${toEth} ETH (${to - balance} wei)`, txHash: hash }
}
