import "server-only"
import { getAddress, parseUnits, type Address, type Hex } from "viem"
import { stakeLineName, tokenLineName } from "@/app/lib/onboarding/grant-lines"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { checkChain, tokenDecimals, type Rpc } from "./chain"
import type { TokenLine } from "./grants"
import { heldSet, loopDebtSymbol, tokenGroups } from "./held-set"
import { LP_USD_EACH, lpRows, planLp, rowOfLine, rowOfMarket, type LinePlan, type LpManifest, type LpRow } from "./lp-mint"
import { resolveLine } from "./manifest"
import { STAKE_AMOUNT, stakePlan, stakesOn } from "./stake"
import type { FaucetWallets } from "./wallets"

/** The step name of a one-market LP ("Get LP" on a market's Pledge or Loop card): `Market 3-105 LP`. */
export const marketLpLine = (ref: string) => `Market ${ref} LP`

/** The `<integrationId>-<marketId>` of a one-market LP step, or null. */
export function marketLpRef(name: string): string | null {
  return /^Market (\d+-\d+) LP$/.exec(name)?.[1] ?? null
}

/**
 * What a wallet's grant is made of on a chain, and how each line is sent. A wallet gets ETH up to the chain's amount,
 * about half of each group of tokens and LPs (held-set.ts, by the wallet's address), and one Umbrella stake. The faucet
 * sends everything from its stock and signs for nobody else. No line charges the front-end fee: the faucet is not an
 * app action, and it never calls the app's fee module.
 *
 * A line is only planned here: worker.ts puts the lines of many wallets in one transaction. Every line stands alone: one
 * that cannot be planned or sent is recorded as failed with a plain reason, and the others go on.
 */

export interface GrantStep {
  readonly step: string
  /** What was sent; for a failed line its plain reason (GRANT_REASONS). */
  readonly detail: string
  /** Transaction hash, for steps that send one. */
  readonly txHash?: Hex
  /** A line that did not arrive; the grant goes on. */
  readonly failed?: true
}

export interface ChainGrantOptions {
  readonly rpc: Rpc
  /** The same reads kept for a moment and shared by every wallet: prices, decimals, pools, approvals. */
  readonly shared: Rpc
  /** The chain id the app runs this chain on: the RPC must report it. */
  readonly chainId: number
  readonly wallets: FaucetWallets
  /** Native ETH the wallet is topped up to, in ETH; "0" gives none. */
  readonly gasEth: string
  readonly tokens: readonly TokenLine[]
  /** The chain's release manifest (Convex's deployment row). */
  readonly manifest: () => Promise<LpManifest | null>
  /** The app's Umbrella deployments; the grant stakes in one of its chain. */
  readonly umbrella?: readonly UmbrellaDeployment[]
}

/**
 * One line of a grant as it happens, for the onboarding card's live list: `queued` for every line first, so the list is
 * whole from the start, then `sent` with its hash, then `confirmed` once mined, or `failed` with its plain reason.
 */
export type GrantProgress = { line: string; phase: "queued" | "sending" | "sent" | "confirmed" | "failed"; txHash?: string; reason?: string }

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

/** LPs in a wallet's first share: one of a Loop row and one other, so Borrow and Loop work before the rest arrives. */
const FIRST_LPS = 2

export interface GrantShares {
  /** Tokens and the first LPs: sent to everyone in the queue before anyone's rest. */
  readonly first: readonly string[]
  readonly rest: readonly string[]
}

/** The grant lines of one chain, planned on its current state. */
export interface GrantLines {
  /** The tokens the faucet gives, as the chain's manifest lists them. */
  readonly tokens: readonly { readonly symbol: string; readonly address: Address }[]
  /** A wallet's lines besides its ETH. */
  shares(wallet: Address): GrantShares
  /** What `line` takes and sends when `signer` gives it to `wallet`. */
  plan(line: string, signer: Address, wallet: Address): Promise<LinePlan>
  /** The most of a token one wallet takes, its LPs and stake included, in units: what the stock is counted in. */
  perPerson(symbol: string): Promise<bigint>
}

export async function grantLines(options: ChainGrantOptions): Promise<GrantLines> {
  const rpc = options.shared
  const chainId = await checkChain(rpc, options.chainId)
  const manifest = await options.manifest()
  if (!manifest) throw new Error(`no deployment of chain ${chainId} in Convex`)
  const rows = await lpRows(rpc, manifest)
  const loops = new Set(rows.filter((row) => row.loop).map((row) => row.name))
  const stakes = stakesOn(options.umbrella ?? [], chainId, manifest.external)
  const amountOf = async (line: TokenLine) => {
    const token = await resolveLine(rpc, chainId, manifest.external, line)
    const address = getAddress(token.address)
    const decimals = await tokenDecimals(rpc, address)
    return { address, symbol: token.symbol, decimals, text: token.amount, amount: parseUnits(token.amount, decimals) }
  }
  return {
    tokens: options.tokens.flatMap(({ symbol }) => {
      const listed = manifest.external.find((e) => e.group === "token" && e.name.toUpperCase() === symbol.toUpperCase())
      return listed ? [{ symbol, address: getAddress(listed.address) }] : []
    }),
    shares(wallet) {
      const held = grantSet(wallet, options.tokens, rows)
      const stake = heldSet(wallet, [{ id: "umbrella", items: stakes.map((s) => s.symbol) }]).get("umbrella")![0]
      const first = [...held.lps.filter((name) => loops.has(name)).slice(0, 1), ...held.lps.filter((name) => !loops.has(name))].slice(0, FIRST_LPS)
      return {
        first: [...held.tokens.map(tokenLineName), ...first],
        rest: [...held.lps.filter((name) => !first.includes(name)), ...(stake ? [stakeLineName(stake)] : [])],
      }
    },
    async plan(line, signer, wallet) {
      if (line.endsWith(" LP")) {
        const ref = marketLpRef(line)
        const asked = ref ? rowOfMarket(rows, ref) : undefined
        const row = ref ? asked?.row : rowOfLine(rows, line)
        return firstPlan((row?.pools ?? []).map((pool) => () => planLp(rpc, manifest, pool, signer, wallet, asked?.market)))
      }
      if (line.startsWith("stake ")) return stakePlan(rpc, stakes.find((s) => s.symbol === line.slice("stake ".length)), signer, wallet)
      const listed = options.tokens.find((t) => tokenLineName(t.symbol) === line)
      if (!listed) throw new Error(`${line} is not listed`)
      const { text, ...need } = await amountOf(listed)
      return { needs: [need], rounds: [], detail: `${text} ${need.symbol} (${need.amount} units) sent` }
    },
    async perPerson(symbol) {
      const listed = options.tokens.find((t) => t.symbol === symbol)
      if (!listed) return 0n
      const line = await amountOf(listed)
      // A wallet gets about half of the LP rows.
      const lps = BigInt(Math.ceil(rows.filter((row) => row.pair.includes(symbol)).length / 2))
      const each = lps > 0n ? (await amountOf({ symbol, usd: LP_USD_EACH })).amount : 0n
      const stake = stakes.some((s) => s.symbol === symbol) ? parseUnits(STAKE_AMOUNT, line.decimals) : 0n
      return line.amount + lps * each + stake
    },
  }
}
