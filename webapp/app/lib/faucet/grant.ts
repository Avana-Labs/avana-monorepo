import "server-only"
import { getAddress, parseEther, parseUnits, type Address, type Hex } from "viem"
import { checkChain, tokenDecimals, type Rpc } from "./chain"
import type { TokenLine } from "./grants"
import { lpCandidates, lpRoles, planLp, roleName, type LpCandidate, type LpManifest, type LpPlan, type LpRole } from "./lp-mint"

/** The step name of a one-market LP ("Get LP" on a market's Pledge or Loop card): `Market 3-105 LP`. */
export const marketLpLine = (ref: string) => `Market ${ref} LP`

/** The `<integrationId>-<marketId>` of a one-market LP step, or null. */
export function marketLpRef(name: string): string | null {
  return /^Market (\d+-\d+) LP$/.exec(name)?.[1] ?? null
}

/** Loop pools past the preferred one that a grant also mints an LP for. */
export const EXTRA_LOOP_LINES = 6
import { LineFailed, resolveLine } from "./manifest"
import { TokenSupply } from "./supply"

/**
 * How a grant is carried out on a chain: the chain id is checked, the wallet is topped up to the gas amount from the
 * faucet wallet when it holds less, each token line is sent to the wallet by the faucet wallet (minted when it is the
 * token's minter, otherwise transferred from its stock: supply.ts), then the faucet wallet mints the "Loop LP" position
 * and one per venue with the wallet as owner, unpledged (lp-mint.ts). A token the faucet wallet can neither mint nor
 * take from its stock fails its line only; each LP line fails on its own (no such market listed, a short stock, a
 * revert) without failing the grant.
 * No step charges the front-end fee: the faucet is not an app action, and it never calls the app's fee module.
 */

export interface GrantStep {
  readonly step: string
  readonly detail: string
  /** Transaction hash, for steps that send one. */
  readonly txHash?: Hex
  /** A line the chain cannot serve (no such token or feed, a token the faucet does not mint); the grant goes on. */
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
  /** Waits for the transaction's receipt; true when it succeeded. */
  confirmed(hash: Hex): Promise<boolean>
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
}

/**
 * The lines of a recorded grant that failed and are worth another try: token and LP lines (a busy RPC, a short stock,
 * a revert). "Get test funds" and Retry re-run these on a grant that is already recorded.
 */
export function failedLines(steps: readonly { readonly step: string; readonly failed?: boolean }[]): string[] {
  return steps.filter((s) => s.failed && (s.step.startsWith("token ") || s.step.endsWith(" LP"))).map((s) => s.step)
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

/**
 * Runs every step of a grant in order; the first step that fails as a whole stops it and is named in the error. With
 * `only`, just the named lines run (the token and LP lines a recorded grant failed, by step name), and no gas is sent
 * unless "gas" is named.
 */
/**
 * One line of a grant as it happens, for the onboarding card's live list (B1b, 15 Dec Sepolia run: one "Sending your
 * test funds…" line for a minute read as frozen): `sent` with its hash, then `confirmed` once mined, or `failed`.
 */
export type GrantProgress = { line: string; phase: "sending" | "sent" | "confirmed" | "failed"; txHash?: string }

export async function runGrant(
  options: ChainGrantOptions,
  wallet: Address,
  only?: ReadonlySet<string>,
  onProgress: (event: GrantProgress) => void = () => undefined,
): Promise<GrantStep[]> {
  const report = (event: GrantProgress) => {
    try {
      onProgress(event)
    } catch {
      // A listener that throws (a closed stream) never stops the grant.
    }
  }
  const wanted = (name: string) => !only || only.has(name)
  const { rpc, minter } = options
  const done: GrantStep[] = []
  const step = async <T,>(name: string, action: () => Promise<T>): Promise<T> => {
    try {
      return await action()
    } catch (error) {
      throw new StepFailed(name, done, error)
    }
  }
  const chainId = await step("check chain", () => checkChain(rpc, options.chainId))
  done.push({ step: "check chain", detail: `chain ${chainId}` })
  const manifest = await step("manifest", async () => {
    const m = await options.manifest()
    if (!m) throw new Error(`no deployment of chain ${chainId} in Convex`)
    return m
  })
  const supply = new TokenSupply(rpc, minter.address)
  let nonce = await step("nonce", () => minter.nonce())
  const sent: { step: GrantStep; hash: Hex }[] = []

  const gasWei = parseEther(options.gasEth)
  if (gasWei > 0n && wanted("gas")) {
    await step("gas", async () => {
      const balance = BigInt((await rpc.request({ method: "eth_getBalance", params: [wallet, "latest"] })) as string)
      if (balance >= gasWei) {
        done.push({ step: "gas", detail: `${options.gasEth} ETH already held` })
        report({ line: "gas", phase: "confirmed" })
        return
      }
      report({ line: "gas", phase: "sending" })
      const hash = await minter.send({ to: wallet, value: gasWei - balance, nonce })
      report({ line: "gas", phase: "sent", txHash: hash })
      nonce++
      sent.push({ step: { step: "gas", detail: `topped up to ${options.gasEth} ETH (${gasWei - balance} wei)`, txHash: hash }, hash })
    })
  }

  for (const line of options.tokens) {
    const name = `token ${line.symbol}`
    if (!wanted(name)) continue
    report({ line: name, phase: "sending" })
    let token
    try {
      token = await resolveLine(rpc, chainId, manifest.external, line)
    } catch (error) {
      if (!(error instanceof LineFailed)) throw new StepFailed(name, done, error)
      done.push({ step: name, detail: error.message, failed: true })
      report({ line: name, phase: "failed" })
      continue
    }
    const decimals = await step(name, () => tokenDecimals(rpc, token.address))
    const units = parseUnits(token.amount, decimals)
    let tx
    try {
      ;[tx] = await supply.provide([{ address: getAddress(token.address), symbol: token.symbol, decimals, amount: units }], wallet)
    } catch (error) {
      done.push({ step: name, detail: error instanceof Error ? error.message : String(error), failed: true })
      report({ line: name, phase: "failed" })
      continue
    }
    const hash = await step(name, () => minter.send({ to: tx!.to, data: tx!.data, nonce }))
    report({ line: name, phase: "sent", txHash: hash })
    nonce++
    sent.push({ step: { step: name, detail: `${token.amount} ${token.symbol} (${units} units) sent`, txHash: hash }, hash })
  }

  // LP lines: each prepared (pool tokens minted to the faucet wallet or taken from its stock, approvals) along with the
  // token lines, then minted to the wallet once its preparation is confirmed. A line that fails is recorded and the grant goes on.
  const lp = new Map<string, GrantStep>()
  const failLine = (name: string, error: unknown) => {
    lp.set(name, { step: name, detail: error instanceof Error ? error.message : String(error), failed: true })
    report({ line: name, phase: "failed" })
  }
  const prepared: { name: string; plan: LpPlan; hashes: Hex[] }[] = []
  const roles = lpRoles(manifest)
  const candidates = await lpCandidates(rpc, manifest).catch((error: unknown) => {
    for (const role of roles) if (wanted(`${roleName(role)} LP`)) failLine(`${roleName(role)} LP`, error)
    return null
  })
  // One line per venue, and one per Loop pool: every Loop market's row opens on an LP the wallet holds, never "No LP"
  // (a fresh wallet had the LP of one Loop market of seven, Sepolia run). The first Loop line keeps its preferred pair.
  const lines: { name: string; role: LpRole; list: readonly LpCandidate[] }[] = []
  for (const role of candidates ? roles : []) {
    const list = candidates![role] ?? []
    lines.push({ name: `${roleName(role)} LP`, role, list })
    if (role !== "Loop") continue
    const pools = new Set<string>()
    for (const candidate of list.slice(1)) {
      const pool = candidate.market.pool.toLowerCase()
      if (pools.has(pool) || pool === list[0]?.market.pool.toLowerCase() || pools.size >= EXTRA_LOOP_LINES) continue
      pools.add(pool)
      lines.push({ name: `Loop ${candidate.market.name} LP`, role, list: [candidate] })
    }
  }
  // "Get LP" on a market the grant did not cover: `Market <integrationId>-<marketId> LP`, minted by whichever line's
  // candidates list that market (marketLpLine).
  for (const name of only ?? []) {
    const ref = marketLpRef(name)
    if (!ref || !candidates) continue
    const match = roles.flatMap((role) => (candidates[role] ?? []).map((c) => ({ role, c }))).find(
      ({ c }) => `${c.market.integrationId}-${c.market.marketId}` === ref,
    )
    lines.push({ name, role: match?.role ?? "Loop", list: match ? [match.c] : [] })
  }
  for (const { name, role, list } of lines.filter((line) => wanted(line.name))) {
    report({ line: name, phase: "sending" })
    if (list.length === 0) {
      failLine(name, new Error(`no ${roleName(role)} market listed on chain ${chainId}`))
      continue
    }
    let plan: LpPlan | undefined
    let reason: unknown
    for (const candidate of list) {
      try {
        plan = await planLp(rpc, manifest, candidate, minter.address, wallet, supply)
        break
      } catch (error) {
        reason ??= error
      }
    }
    if (!plan) {
      failLine(name, reason)
      continue
    }
    const hashes: Hex[] = []
    try {
      for (const tx of plan.prep) {
        hashes.push(await minter.send({ to: tx.to, data: tx.data, nonce }))
        nonce++
      }
      prepared.push({ name, plan, hashes })
    } catch (error) {
      failLine(name, error)
    }
  }

  for (const s of sent) {
    const ok = await step(s.step.step, () => minter.confirmed(s.hash))
    if (!ok) throw new StepFailed(s.step.step, done, new Error(`transaction ${s.hash} reverted`))
    done.push(s.step)
    report({ line: s.step.step, phase: "confirmed", txHash: s.hash })
  }

  // Every position mint is sent before any is waited on, so ten LP lines take about one block, not ten in a row (the
  // grant route has 300 s; one-by-one waits on Sepolia's 12 s blocks came close to it).
  const minting: { name: string; plan: LpPlan; hash: Hex }[] = []
  for (const { name, plan, hashes } of prepared) {
    try {
      for (const hash of hashes) if (!(await minter.confirmed(hash))) throw new Error(`preparation transaction ${hash} reverted`)
      const hash = await minter.send({ to: plan.position.to, data: plan.position.data, nonce })
      report({ line: name, phase: "sent", txHash: hash })
      nonce++
      minting.push({ name, plan, hash })
    } catch (error) {
      failLine(name, error)
    }
  }
  await Promise.all(
    minting.map(async ({ name, plan, hash }) => {
      try {
        if (!(await minter.confirmed(hash))) throw new Error(`position mint ${hash} reverted`)
        lp.set(name, { step: name, detail: plan.detail, txHash: hash })
        report({ line: name, phase: "confirmed", txHash: hash })
      } catch (error) {
        failLine(name, error)
      }
    }),
  )
  for (const { name } of lines) {
    const line = lp.get(name)
    if (line) done.push(line)
  }
  for (const [name, line] of lp) if (!lines.some((entry) => entry.name === name)) done.push(line)
  return done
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
  if (!(await minter.confirmed(hash))) throw new Error(`gas top-up ${hash} reverted`)
  return { step: "gas refill", detail: `topped up to ${toEth} ETH (${to - balance} wei)`, txHash: hash }
}
