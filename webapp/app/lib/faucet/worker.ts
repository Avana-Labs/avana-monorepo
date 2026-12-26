import "server-only"
import { encodeFunctionData, getAddress, maxUint256, parseAbi, parseEther, type Address, type Hex } from "viem"
import { GRANT_REASONS, plainGrantReason } from "@/app/lib/onboarding/grant-lines"
import { mintData, tokenBalance, tokenMinter, transferFromData, type Rpc } from "./chain"
import { grantLines, type ChainGrantOptions, type GrantLines } from "./grant"
import { READS_AT_ONCE, mapLimit } from "./lp-mint"
import { MULTICALL3 } from "./reads"
import { isTransientRpcError } from "./retry"
import type { FaucetQueue, QueueJob, QueuePart, QueueTx } from "./store"
import { MAX_RAISES, TX_GAS_CAP, type Call } from "./wallets"

/**
 * The faucet's worker: it holds one lane of the queue (Convex's faucetQueue.ts), sends the waiting jobs of many wallets
 * in one transaction, waits for its block, and goes on until the lane is empty or its time is up. The server function of
 * whoever joined runs it, for everyone in the lane, so more people bring more workers, up to one per lane.
 *
 * A batch is all or nothing on the chain, so it is estimated first; when the estimate reverts, each line is tried
 * alone and only the ones that revert are left out, with their reason.
 */

const ERC20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
])
const BALANCE = parseAbi(["function getEthBalance(address who) view returns (uint256)"])

/** Jobs one lease takes: an ETH transfer is small, a first share about 0.45M gas. */
const TAKE = { gas: 250, share: 28 }
/** What a batch aims for, under the cap a transaction may ask for: an estimate and the state it lands on differ. */
const BATCH_GAS = 14_500_000n
/** Rough gas of a line, to fill a batch before its estimate. */
const LINE_GAS = { token: 25_000n, lp: 160_000n, stake: 400_000n, base: 100_000n }
/**
 * A sending wallet's own ETH pays its fees: filled up to this, or to twice what a full batch may cost when that is
 * more, once it holds less than one such batch. With less, every node refuses its transactions.
 */
export const FLOAT_ETH = parseEther("0.03")
const floatFor = (batch: bigint) => (batch * 2n > FLOAT_ETH ? batch * 2n : FLOAT_ETH)
/** Wallets one setup transaction prepares (about 1.9M gas each on a live chain). */
const SETUP_AT_ONCE = 6
/** Rough gas of one setup call, used only before the faucet wallet is delegated. */
const SETUP_CALL_GAS = 120_000n
/** A transaction not mined in this long is sent again at a higher fee, this often. */
const RESEND_AFTER_MS = 45_000
const RESENDS = 3
/** Once a lane's nonce shows used, how long its own transactions' receipts are still looked for. */
const RECEIPT_AFTER_NONCE_MS = 15_000
/** A person's first funds offer a higher fee than anyone's later LPs: a full block takes them first. */
const FIRST_RAISE = 1
/** How long past its time a worker still follows the transaction it sent. */
const FOLLOW_MS = 40_000
/** Estimates made side by side while a worker looks for the lines that revert. */
const TRIES_AT_ONCE = 8
/** How long the chain's list of lines is kept: every wallet of a crowd reads the same one. */
const LINES_FOR_MS = 20_000

export interface WorkerOptions {
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
  readonly id: () => string
  readonly log: (message: string) => void
  /** How often a transaction's receipt is asked for. */
  readonly receiptMs?: number
}

type Failed = { step: string; detail: string; failed: true }

/** One line of one job, ready for a batch. */
interface Unit {
  readonly job: QueueJob
  readonly line: string
  readonly calls: readonly (Call & { readonly key?: string })[]
  /** Tokens the line takes from the sending wallet, which draws them from the faucet wallet at the batch's start. */
  readonly spends: readonly { readonly token: Address; readonly amount: bigint }[]
  /** Tokens the line sends straight from the faucet wallet. */
  readonly gives: readonly { readonly token: Address; readonly amount: bigint }[]
  readonly detail: string
}

/** What a batch leaves behind: the lines still to send of each job, and those that cannot be sent. */
interface Leftover {
  readonly next: Map<string, string[]>
  readonly failed: Map<string, Failed[]>
}

/** Another worker has the lane: this one sends nothing more and changes nothing. */
class LaneLost extends Error {}
/** A transaction is still in flight: the lane's record stays for the next worker, which looks it up first. */
class InFlight extends Error {
  constructor() {
    super("its transaction was not mined in time")
  }
}

const lineGas = (line: string) => (line.startsWith("token ") ? LINE_GAS.token : line.startsWith("stake ") ? LINE_GAS.stake : LINE_GAS.lp)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
/** The batch itself is refused: it reverts, or needs more gas than a transaction may have. */
const isRevert = (error: unknown) => /revert|gas required exceeds|exceeds (?:block )?gas|out of gas|gas limit too high/i.test(messageOf(error))
/**
 * A node that turned the transaction down for what it is: nothing was sent. Any other answer (a timeout, a gateway's
 * error, words no one has seen) may hide a send that went through.
 */
const isRefused = (error: unknown) =>
  /insufficient funds|intrinsic gas|exceeds (?:block )?gas|gas limit too high|max fee per gas less than|invalid (?:sender|signature|chain)|in-flight transaction limit/i.test(messageOf(error))

const readUint = async (rpc: Rpc, to: Address, data: Hex): Promise<bigint> => BigInt((await rpc.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex)
const ethOf = (rpc: Rpc, who: Address) => readUint(rpc, MULTICALL3, encodeFunctionData({ abi: BALANCE, functionName: "getEthBalance", args: [who] }))
const mayDraw = async (rpc: Rpc, token: Address, owner: Address, spender: Address) =>
  (await readUint(rpc, token, encodeFunctionData({ abi: ERC20, functionName: "allowance", args: [owner, spender] }))) > maxUint256 / 2n
const approve = (token: Address, spender: Address): Call => ({ to: token, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, maxUint256] }) })

export class Worker {
  /** Lanes seen ready for good: delegated and allowed to draw the stock. Their ETH is read again before each batch. */
  private readonly ready = new Set<number>()
  private readonly nonces = new Map<number, number>()
  private readonly running = new Map<number, Promise<void>>()
  private known: { at: number; lines: Promise<GrantLines> } | null = null

  constructor(
    private readonly chain: ChainGrantOptions,
    private readonly queue: FaucetQueue,
    private readonly options: WorkerOptions,
  ) {}

  /** The chain's grant lines, kept for a moment. */
  lines(): Promise<GrantLines> {
    const at = this.options.now()
    if (!this.known || at - this.known.at > LINES_FOR_MS) {
      const lines = grantLines(this.chain)
      this.known = { at, lines }
      lines.catch(() => (this.known = null))
    }
    return this.known.lines
  }

  /** Works a lane until it is empty or `until` comes. A lane this server already works is joined, not started twice. */
  drive(lane: number, until: number): Promise<void> {
    const known = this.running.get(lane)
    if (known) return known
    const run = this.work(lane, until)
      .catch((error: unknown) => this.options.log(`faucet: lane ${lane} on ${this.chain.chainId} stopped: ${messageOf(error)}`))
      .finally(() => this.running.delete(lane))
    this.running.set(lane, run)
    return run
  }

  /** Settles once every lane this server works is done, so the server stays up for the wallets it serves. */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all(this.running.values())
  }

  private async work(lane: number, until: number): Promise<void> {
    const { queue, options, chain } = this
    if (lane > 0 && !(await this.laneReady(lane))) await this.drive(0, until)
    const leaseId = options.id()
    const letGo = () => queue.release(chain.chainId, lane, leaseId, { failed: [], tried: false, keep: false })
    for (let empty = 0; ; ) {
      const lease = await queue.lease(chain.chainId, lane, leaseId, lane === 0 ? TAKE.gas : TAKE.share)
      if (lease.state === "busy") return
      try {
        if (lease.state === "resume") {
          await this.takeOver(lane, leaseId, lease.txs, until)
          continue
        }
        if (lane === 0) await this.prepare(leaseId, until)
        // Its setup is still on its way, or its ETH ran low while the faucet wallet was busy.
        else if (!(await this.laneReady(lane))) return void (await letGo())
        if (options.now() >= until) return void (await letGo())
        if (lease.jobs.length === 0) {
          // One more look: a wallet that joined a moment ago is served by this worker, not by a new one.
          if (++empty > 1) return void (await letGo())
          await options.sleep(400)
          continue
        }
        empty = 0
        await (lane === 0 ? this.sendEth(leaseId, lease.jobs, until) : this.sendShares(lane, leaseId, lease.jobs, until))
      } catch (error) {
        options.log(`faucet: a batch of lane ${lane} on ${chain.chainId} failed: ${messageOf(error)}`)
        if (error instanceof LaneLost || error instanceof InFlight) return
        // A sending wallet short of ETH says nothing about its jobs: it is filled up, and they go out next.
        const tried = !/insufficient funds/i.test(messageOf(error))
        await queue.release(chain.chainId, lane, leaseId, { failed: [], tried, keep: false }).catch(() => undefined)
        return
      }
    }
  }

  /** Whether a sending wallet is delegated, may draw every token, and has ETH for its fees. */
  private async laneReady(lane: number): Promise<boolean> {
    const { chain } = this
    const who = chain.wallets.address(lane)
    if (!this.ready.has(lane)) {
      const { tokens } = await this.lines()
      const main = chain.wallets.address(0)
      const [delegated, ...allowed] = await Promise.all([chain.wallets.delegated(lane), ...tokens.map((token) => mayDraw(chain.rpc, token.address, main, who))])
      if (!delegated || !allowed.every(Boolean)) return false
      this.ready.add(lane)
    }
    const [eth, batch] = await Promise.all([ethOf(chain.rpc, who), chain.wallets.mostCost()])
    return eth >= batch
  }

  /**
   * The faucet wallet's part of the setup: the lanes' delegations, allowances and fee ETH, in as few batches as it takes.
   * Each is recorded on the lane before it is sent: one not mined in time is followed, or ended, by the next worker,
   * never sent again beside it.
   */
  private async prepare(leaseId: string, until: number): Promise<void> {
    const { chain, options, queue } = this
    const { wallets } = chain
    const lanes = Array.from({ length: wallets.lanes }, (_, i) => i + 1)
    const isReady = await mapLimit(lanes, READS_AT_ONCE, (lane) => this.laneReady(lane))
    const waiting = lanes.filter((_, i) => !isReady[i])
    if (waiting.length === 0 && this.ready.has(0)) return
    const { tokens } = await this.lines()
    const main = wallets.address(0)
    let self = await wallets.delegated(0)
    const batch = await wallets.mostCost()
    for (let i = 0; i < Math.max(1, waiting.length); i += SETUP_AT_ONCE) {
      const part = waiting.slice(i, i + SETUP_AT_ONCE)
      const calls: Call[] = i === 0 ? await this.mintStock(tokens) : []
      const delegate = self ? [] : [0]
      for (const lane of part) {
        const who = wallets.address(lane)
        const [delegated, eth, ...allowed] = await Promise.all([wallets.delegated(lane), ethOf(chain.rpc, who), ...tokens.map((token) => mayDraw(chain.rpc, token.address, main, who))])
        if (!delegated) delegate.push(lane)
        calls.push(...tokens.filter((_, n) => !allowed[n]).map((token) => approve(token.address, who)))
        if (eth < batch) calls.push({ to: who, value: floatFor(batch) - eth })
      }
      if (calls.length === 0 && delegate.length === 0) break
      // Estimated once the faucet wallet is delegated; before that a node would run these calls against a wallet with no code.
      const gas = delegate.length === 0
        ? ((await wallets.estimate(0, calls)) * 23n) / 20n
        : 80_000n + BigInt(calls.length) * SETUP_CALL_GAS + BigInt(delegate.length) * 40_000n
      const nonce = await this.nonceOf(0)
      const { hash, raw } = await wallets.sign(0, { calls, nonce, gas: gas < TX_GAS_CAP ? gas : TX_GAS_CAP, delegate })
      await this.mustHold(queue.sent(chain.chainId, 0, leaseId, { hash, nonce, jobs: [] }))
      await wallets.broadcast(raw).catch((error: unknown) => {
        if (isRefused(error)) throw error
        options.log(`faucet: sending the setup on ${chain.chainId} answered: ${messageOf(error)}`)
      })
      const deadline = Math.min(until + FOLLOW_MS, options.now() + RESEND_AFTER_MS * 2)
      let ended = await wallets.receipt(hash)
      while (ended === null && options.now() < deadline) {
        await options.sleep(options.receiptMs ?? 1_500)
        ended = await wallets.receipt(hash)
      }
      if (ended === null) throw new InFlight()
      if (ended !== "success") throw new Error(`the faucet's setup transaction ${hash} reverted`)
      await this.mustHold(queue.settle(chain.chainId, 0, leaseId, hash))
      this.nonces.set(0, nonce + 1)
      self = true
    }
    this.ready.add(0)
  }

  /** Stock of the tokens the faucet wallet is itself the minter of (a local chain), when it holds little. */
  private async mintStock(tokens: GrantLines["tokens"]): Promise<Call[]> {
    const { chain } = this
    const main = chain.wallets.address(0)
    const want = 10n ** 30n
    const calls = await Promise.all(
      tokens.map(async ({ address }): Promise<Call[]> => {
        const minter = await tokenMinter(chain.shared, address)
        if (minter === null || getAddress(minter) !== main || (await tokenBalance(chain.rpc, address, main)) >= want / 2n) return []
        return [{ to: address, data: mintData(main, want) }]
      }),
    )
    return calls.flat()
  }

  /**
   * The nonce of a wallet's next transaction: a node a block behind never takes it back. The faucet wallet also sends
   * the pool rebalance's swaps, so its next nonce skips one still in flight: a grant never replaces it. A swap recorded
   * on the lane is followed first, and ended if no block takes it (takeOver). Every other lane sends only this worker's
   * transactions, each followed to its block first.
   */
  private async nonceOf(lane: number): Promise<number> {
    const { wallets } = this.chain
    const next = lane === 0 && wallets.pendingNonce ? await wallets.pendingNonce(0) : await wallets.nonce(lane)
    return Math.max(this.nonces.get(lane) ?? 0, next)
  }

  private async mustHold(answer: Promise<{ readonly ok: boolean }>): Promise<void> {
    if (!(await answer).ok) throw new LaneLost()
  }

  /** ETH for every wallet of the batch, up to the chain's amount, while the faucet wallet has it. */
  private async sendEth(leaseId: string, jobs: readonly QueueJob[], until: number): Promise<void> {
    const { chain } = this
    const each = parseEther(chain.gasEth)
    const [held, ...balances] = await Promise.all([ethOf(chain.rpc, chain.wallets.address(0)), ...jobs.map((job) => ethOf(chain.rpc, getAddress(job.wallet)))])
    // The lanes' usual fees are kept back: without them no token could be sent either. A fixed amount, so a spike in
    // the network's fee never turns people's ETH away.
    let left = held! - FLOAT_ETH * BigInt(chain.wallets.lanes)
    const parts: QueuePart[] = []
    const units: Unit[] = []
    for (const [i, job] of jobs.entries()) {
      const value = each - balances[i]!
      if (value <= 0n) parts.push({ id: job.id, steps: [{ step: "gas", detail: `${chain.gasEth} ETH already held`, kept: true }] })
      else if (left < value) parts.push({ id: job.id, steps: [{ step: "gas", detail: GRANT_REASONS.stock, failed: true }] })
      else {
        left -= value
        units.push({ job, line: "gas", calls: [{ to: getAddress(job.wallet), value }], spends: [], gives: [], detail: `topped up to ${chain.gasEth} ETH (${value} wei)` })
      }
    }
    await this.report(left > 0n ? left : 0n, each).catch((error: unknown) => this.options.log(`faucet: the stock report failed: ${messageOf(error)}`))
    await this.sendUnits(0, leaseId, units, new Map(), { next: new Map(), failed: new Map() }, until, parts)
  }

  /** How many more people the stock covers, for the team's email. */
  private async report(ethLeft: bigint, each: bigint): Promise<void> {
    const { chain } = this
    const { tokens, perPerson } = await this.lines()
    const main = chain.wallets.address(0)
    const left = await Promise.all(
      tokens.map(async ({ symbol, address }) => {
        const [need, held] = await Promise.all([perPerson(symbol), tokenBalance(chain.shared, address, main)])
        return { symbol, people: need > 0n ? Number(held / need) : Number.MAX_SAFE_INTEGER }
      }),
    )
    const least = left.sort((a, b) => a.people - b.people)[0]
    if (least) await this.queue.report(chain.chainId, { ethLeft: Number(ethLeft / each), tokenLeft: least.people, token: least.symbol, wallet: main })
  }

  /** Tokens, LPs and stakes of the lane's jobs, as many lines as one transaction holds; the rest of a job waits again. */
  private async sendShares(lane: number, leaseId: string, jobs: readonly QueueJob[], until: number): Promise<void> {
    const { chain } = this
    const main = chain.wallets.address(0)
    const signer = chain.wallets.address(lane)
    const lines = await this.lines()
    const left: Leftover = { next: new Map(), failed: new Map() }
    const wanted: { job: QueueJob; line: string }[] = []
    let room = BATCH_GAS - LINE_GAS.base
    for (const job of jobs) {
      const shares = job.lines ? { first: job.lines, rest: [] } : lines.shares(getAddress(job.wallet))
      const whole = shares.first.reduce((sum, line) => sum + lineGas(line), 0n)
      // A first share goes whole or waits for the next batch; the rest of a grant may be spread over several.
      if (!job.lines && whole > room && wanted.length > 0) continue
      const now = shares.first.filter((line) => {
        if (lineGas(line) > room && (job.lines || wanted.length > 0)) return false
        room -= lineGas(line)
        return true
      })
      if (now.length === 0) continue
      left.next.set(job.id, [...shares.first.filter((line) => !now.includes(line)), ...shares.rest])
      wanted.push(...now.map((line) => ({ job, line })))
    }
    const planned = (
      await mapLimit(wanted, READS_AT_ONCE * 4, async ({ job, line }): Promise<Unit | null> => {
        try {
          const plan = await lines.plan(line, signer, getAddress(job.wallet))
          const takes = plan.needs.map((need) => ({ token: getAddress(need.address), amount: need.amount }))
          const token = line.startsWith("token ")
          const calls = token ? takes.map((t) => ({ to: t.token, data: transferFromData(main, getAddress(job.wallet), t.amount) })) : plan.rounds.flat()
          return { job, line, calls, spends: token ? [] : takes, gives: token ? takes : [], detail: plan.detail }
        } catch (error) {
          // A node that did not answer is no reason to give a line up: the job waits again.
          if (isTransientRpcError(error)) throw error
          this.fail(left, job, line, error)
          return null
        }
      })
    ).filter((unit): unit is Unit => unit !== null)
    // Each token once: the faucet wallet's stock, and what an earlier batch left with this wallet.
    const used = [...new Set(planned.flatMap((unit) => [...unit.gives, ...unit.spends].map((t) => t.token)))]
    const own = new Map<Address, bigint>()
    const stock = new Map<Address, bigint>()
    await Promise.all(
      used.map(async (token) => {
        const [there, here] = await Promise.all([tokenBalance(chain.rpc, token, main), tokenBalance(chain.rpc, token, signer)])
        own.set(token, here)
        stock.set(token, there + here)
      }),
    )
    const units = planned.filter((unit) => {
      const takes = [...unit.gives, ...unit.spends]
      if (takes.some((t) => stock.get(t.token)! < t.amount)) {
        this.fail(left, unit.job, unit.line, new Error("the faucet wallet's stock is short (refill it: webapp/scripts/faucet-stock.mjs)"))
        return false
      }
      for (const t of takes) stock.set(t.token, stock.get(t.token)! - t.amount)
      return true
    })
    await this.sendUnits(lane, leaseId, units, own, left, until)
  }

  /** Records a line as not sent, in plain words; the raw error goes to the server's log only. */
  private fail(left: Leftover, job: QueueJob, line: string, error: unknown) {
    this.options.log(`faucet: ${line} for ${job.wallet} on ${this.chain.chainId} failed: ${messageOf(error)}`)
    left.failed.set(job.id, [...(left.failed.get(job.id) ?? []), { step: line, detail: plainGrantReason(messageOf(error)), failed: true }])
  }

  /** The calls of a batch: what this wallet draws first, each approval once, then every line's own calls. */
  private callsOf(lane: number, units: readonly Unit[], own: ReadonlyMap<Address, bigint>): Call[] {
    const { wallets } = this.chain
    const spends = new Map<Address, bigint>()
    const approvals = new Map<string, Call>()
    for (const unit of units) {
      for (const t of unit.spends) spends.set(t.token, (spends.get(t.token) ?? 0n) + t.amount)
      for (const call of unit.calls) if (call.key) approvals.set(call.key, call)
    }
    const drawn = [...spends].flatMap(([token, amount]) => {
      const short = amount - (own.get(token) ?? 0n)
      return short > 0n ? [{ to: token, data: transferFromData(wallets.address(0), wallets.address(lane), short) }] : []
    })
    return [...drawn, ...approvals.values(), ...units.flatMap((unit) => unit.calls.filter((call) => !call.key))]
  }

  /**
   * A smaller batch: without its last job, or without some lines of its only one. A first share taken out is not
   * recorded as begun: it waits whole.
   */
  private smaller(units: readonly Unit[], left: Leftover): Unit[] {
    const jobs = [...new Set(units.map((unit) => unit.job))]
    const last = jobs.at(-1)!
    const out = jobs.length > 1 ? units.filter((unit) => unit.job === last) : units.slice(Math.max(1, Math.floor(units.length * 0.75)))
    if (jobs.length > 1 && !last.lines) {
      left.next.delete(last.id)
      left.failed.delete(last.id)
    } else left.next.set(last.id, [...out.map((unit) => unit.line), ...(left.next.get(last.id) ?? [])])
    return units.filter((unit) => !out.includes(unit))
  }

  /** Estimates a batch, leaving out the lines that revert alone, then sends it and sees it into a block. */
  private async sendUnits(lane: number, leaseId: string, all: readonly Unit[], own: ReadonlyMap<Address, bigint>, left: Leftover, until: number, known: readonly QueuePart[] = []): Promise<void> {
    const { chain, queue } = this
    let units = [...all]
    let gas = 0n
    for (let tried = false; units.length > 0; ) {
      try {
        gas = (await chain.wallets.estimate(lane, this.callsOf(lane, units, own))) * 23n / 20n
        if (gas <= TX_GAS_CAP || units.length === 1) break
        units = this.smaller(units, left)
      } catch (error) {
        if (!isRevert(error)) throw error
        const count = units.length
        if (!tried) {
          tried = true
          const alone = await mapLimit(units, TRIES_AT_ONCE, (unit) =>
            chain.wallets.estimate(lane, this.callsOf(lane, [unit], own)).then(
              () => null,
              (reason: unknown) => {
                if (!isRevert(reason)) throw reason
                return { reason }
              },
            ),
          )
          units = units.filter((unit, i) => {
            if (alone[i]) this.fail(left, unit.job, unit.line, alone[i].reason)
            return !alone[i]
          })
        }
        // Each works alone and together they do not: fewer of them now.
        if (units.length === count) {
          if (count > 1) units = this.smaller(units, left)
          else {
            this.fail(left, units[0]!.job, units[0]!.line, error)
            units = []
          }
        }
      }
    }
    const ids = new Set([...units.map((unit) => unit.job.id), ...left.next.keys(), ...left.failed.keys()])
    const parts: QueuePart[] = [
      ...known,
      ...[...ids].map((id) => ({
        id,
        steps: [...units.filter((unit) => unit.job.id === id).map((unit) => ({ step: unit.line, detail: unit.detail })), ...(left.failed.get(id) ?? [])],
        ...(left.next.get(id)?.length ? { next: left.next.get(id) } : {}),
      })),
    ]
    if (units.length === 0) return this.mustHold(queue.release(chain.chainId, lane, leaseId, { failed: parts, tried: false, keep: true }))
    const urgent = units.some((unit) => unit.job.stage === 0)
    await this.send(lane, leaseId, { calls: this.callsOf(lane, units, own), gas: gas < TX_GAS_CAP ? gas : TX_GAS_CAP, parts, urgent }, until)
  }

  /** Waits up to `forMs` for one of a nonce's transactions to be mined, then records what it gave. */
  private async mined(lane: number, leaseId: string, nonce: number, hashes: readonly Hex[], forMs: number): Promise<boolean> {
    const { chain, queue, options } = this
    const end = options.now() + forMs
    for (;;) {
      const ends = await Promise.all(hashes.map((hash) => chain.wallets.receipt(hash)))
      const i = ends.findIndex((ended) => ended !== null)
      if (i >= 0) {
        this.nonces.set(lane, nonce + 1)
        if (ends[i] === "success") await this.mustHold(queue.settle(chain.chainId, lane, leaseId, hashes[i]!))
        // It ran on a state its estimate did not see: its jobs are planned again.
        else await this.mustHold(queue.release(chain.chainId, lane, leaseId, { failed: [], tried: true, keep: true }))
        return true
      }
      if (options.now() >= end) return false
      await options.sleep(options.receiptMs ?? 1_500)
    }
  }

  /**
   * After a full wait with no receipt: whether the nonce is used. One of the recorded transactions may have taken it
   * since the last look, or a node may show the nonce before the receipt, so their receipts are looked up again first:
   * releasing jobs a mined transaction already gave would send them twice. Only a nonce none of them took sends the jobs
   * back to wait.
   */
  private async overtaken(lane: number, leaseId: string, nonce: number, hashes: readonly Hex[]): Promise<boolean> {
    const next = await this.chain.wallets.nonce(lane)
    if (next <= nonce) return false
    if (await this.mined(lane, leaseId, nonce, hashes, RECEIPT_AFTER_NONCE_MS)) return true
    this.nonces.set(lane, next)
    await this.mustHold(this.queue.release(this.chain.chainId, lane, leaseId, { failed: [], tried: true, keep: true }))
    return true
  }

  /**
   * Sends a batch and follows its nonce to a block. Every transaction is recorded before it is sent and all of them use
   * the same nonce, so at most one is ever mined, and what it gave is known even to a worker that takes over.
   */
  private async send(lane: number, leaseId: string, batch: { calls: readonly Call[]; gas: bigint; parts: readonly QueuePart[]; urgent: boolean }, until: number): Promise<void> {
    const { chain, queue, options } = this
    const nonce = await this.nonceOf(lane)
    const hashes: Hex[] = []
    for (let raise = 0; raise <= RESENDS; raise++) {
      const { hash, raw } = await chain.wallets.sign(lane, { calls: batch.calls, nonce, gas: batch.gas, raise: raise + (batch.urgent ? FIRST_RAISE : 0) })
      await this.mustHold(queue.sent(chain.chainId, lane, leaseId, { hash, nonce, jobs: batch.parts }))
      hashes.push(hash)
      try {
        await chain.wallets.broadcast(raw)
      } catch (error) {
        if (hashes.length === 1 && isRefused(error)) throw error
        options.log(`faucet: sending lane ${lane} on ${chain.chainId} answered: ${messageOf(error)}`)
      }
      const time = Math.min(RESEND_AFTER_MS, until + FOLLOW_MS - options.now())
      if (await this.mined(lane, leaseId, nonce, hashes, time)) return
      if (time < RESEND_AFTER_MS) break
      if (await this.overtaken(lane, leaseId, nonce, hashes)) return
    }
    throw new InFlight()
  }

  /**
   * A lane whose worker stopped with a transaction recorded. It is followed first; one that is never mined is ended by
   * an empty transaction on the same nonce, and only then do its jobs wait again.
   */
  private async takeOver(lane: number, leaseId: string, txs: readonly QueueTx[], until: number): Promise<void> {
    const { chain, queue } = this
    const nonce = txs[0]!.nonce
    const hashes = txs.map((tx) => tx.hash as Hex)
    const time = () => Math.min(RESEND_AFTER_MS, Math.max(0, until + FOLLOW_MS - this.options.now()))
    const waited = time()
    if (await this.mined(lane, leaseId, nonce, hashes, waited)) return
    if (waited < RESEND_AFTER_MS) throw new InFlight()
    if (await this.overtaken(lane, leaseId, nonce, hashes)) return
    const { hash, raw } = await chain.wallets.sign(lane, { calls: [], nonce, gas: 100_000n, raise: MAX_RAISES })
    await this.mustHold(queue.sent(chain.chainId, lane, leaseId, { hash, nonce, jobs: [] }))
    await chain.wallets.broadcast(raw).catch((error: unknown) => this.options.log(`faucet: ending lane ${lane}'s nonce on ${chain.chainId} answered: ${messageOf(error)}`))
    if (!(await this.mined(lane, leaseId, nonce, [...hashes, hash], time()))) throw new InFlight()
  }
}
