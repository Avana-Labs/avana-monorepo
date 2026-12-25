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

export const marketLpLine = (ref: string) => `Market ${ref} LP`

export function marketLpRef(name: string): string | null {
  return /^Market (\d+-\d+) LP$/.exec(name)?.[1] ?? null
}

/** What a wallet's grant is made of on a chain, and how each line is sent. The faucet sends everything from its stock and signs for nobody else. */

export interface GrantStep {
  readonly step: string
  readonly detail: string
  /** Transaction hash, for steps that send one. */
  readonly txHash?: Hex
  readonly failed?: true
}

export interface ChainGrantOptions {
  readonly rpc: Rpc
  /** The same reads kept for a moment and shared by every wallet: prices, decimals, pools, approvals. */
  readonly shared: Rpc
  /** The chain id the app runs this chain on: the RPC must report it. */
  readonly chainId: number
  readonly wallets: FaucetWallets
  readonly gasEth: string
  readonly tokens: readonly TokenLine[]
  readonly manifest: () => Promise<LpManifest | null>
  readonly umbrella?: readonly UmbrellaDeployment[]
}

/** One line of a grant as it happens, for the onboarding card's live list: `queued` for every line first, so the list is whole from the start, then `sent` with its hash, then `confirmed` once mined, or `failed` with its plain reason. */
export type GrantProgress = { line: string; phase: "queued" | "sending" | "sent" | "confirmed" | "failed"; txHash?: string; reason?: string }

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

export function grantSet(wallet: Address, tokens: readonly TokenLine[], rows: readonly LpRow[]): { tokens: string[]; lps: string[] } {
  const sections = new Map<string, string[]>()
  for (const row of rows) sections.set(row.section, [...(sections.get(row.section) ?? []), row.name])
  const heldRows = new Set([...heldSet(wallet, [...sections].map(([id, items]) => ({ id, items }))).values()].flat())
  const lps = rows.filter((row) => heldRows.has(row.name))
  const must = ["USDC", ...lps.filter((row) => row.loop).map((row) => loopDebtSymbol(row.pair))]
  const heldTokens = new Set([...heldSet(wallet, tokenGroups(tokens.map((t) => t.symbol), must)).values()].flat())
  return { tokens: tokens.filter((t) => heldTokens.has(t.symbol)).map((t) => t.symbol), lps: lps.map((row) => row.name) }
}

const FIRST_LPS = 2

export interface GrantShares {
  readonly first: readonly string[]
  readonly rest: readonly string[]
}

export interface GrantLines {
  readonly tokens: readonly { readonly symbol: string; readonly address: Address }[]
  shares(wallet: Address): GrantShares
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
      const lps = BigInt(Math.ceil(rows.filter((row) => row.pair.includes(symbol)).length / 2))
      const each = lps > 0n ? (await amountOf({ symbol, usd: LP_USD_EACH })).amount : 0n
      const stake = stakes.some((s) => s.symbol === symbol) ? parseUnits(STAKE_AMOUNT, line.decimals) : 0n
      return line.amount + lps * each + stake
    },
  }
}
