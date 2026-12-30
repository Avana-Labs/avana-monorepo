// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { createTool } from "@convex-dev/agent"
import { z } from "zod"
import type { Id } from "../../_generated/dataModel"
import { internal } from "../../_generated/api"
import { healthWatchName, positionsNamed, type WatchablePosition } from "./sandboxSnapshot"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"
import { CONNECT_FIRST_GUIDANCE, ETH_SELL_REFUSED, LOOP_WHOLE_LP_NOTE, loopCardOn } from "./actionIntent"
import { sellsGasEth } from "./cardPolicy"

/**
 * Ask AI's action tools. A proposal is structured intent only (what, which asset, how much, where): never calldata,
 * never a signature. The chat shows the app's own action card or Swap form prefilled from it, and the user's wallet
 * confirms. Check-ins are read-only watches; they alert and never trade.
 */
export const ACTION_PROPOSAL_KINDS = {
  lend: ["deposit", "withdraw"],
  borrow: ["supply", "borrow", "repay", "remove", "claim"],
  loop: ["loop", "deleverage", "close"],
  umbrella: ["stake", "cooldown", "unstake", "claim"],
} as const

const amount = z
  .string()
  .regex(/^\d*\.?\d+$/, "a plain decimal amount")
  .max(40)

export const proposeActionInput = z.object({
  product: z.enum(["lend", "borrow", "loop", "umbrella"]),
  kind: z.enum(["deposit", "withdraw", "supply", "borrow", "repay", "remove", "claim", "loop", "deleverage", "close", "stake", "cooldown", "unstake"]),
  assetId: z.string().min(1).max(40).optional(),
  marketId: z.string().min(1).max(160).optional(),
  amount: amount.optional(),
  leverage: z.string().regex(/^\d+(\.\d+)?$/).max(8).optional(),
})

export const proposeSwapInput = z.object({
  from: z.string().min(1).max(40),
  to: z.string().min(1).max(40),
  amount: amount.optional(),
})

export function proposeAction(input: z.infer<typeof proposeActionInput>) {
  const kinds = ACTION_PROPOSAL_KINDS[input.product] as readonly string[]
  if (!kinds.includes(input.kind)) return { proposed: false as const, message: `${input.product} has no ${input.kind} action.` }
  return { proposed: true as const, type: "action" as const, ...input, confirm: "wallet" as const }
}

export function proposeSwap(input: z.infer<typeof proposeSwapInput>) {
  if (input.from.toLowerCase() === input.to.toLowerCase()) return { proposed: false as const, message: "Pick two different tokens." }
  const unknown = [input.from, input.to].find((token) => !ASK_AI_PRICE_SYMBOLS.has(token.toLowerCase()))
  if (unknown) return { proposed: false as const, message: `${unknown.toUpperCase()} is not available to swap on Avana.` }
  return { proposed: true as const, type: "swap" as const, ...input, confirm: "wallet" as const }
}

const checkinInput = z.object({
  kind: z.enum(["price", "health", "rate"]),
  symbol: z.string().min(1).max(16).optional(),
  direction: z.enum(["above", "below"]),
  threshold: z.number().finite(),
  position: z.string().min(1).max(120).optional(),
})

export function watchedPosition(input: { kind: string; position?: string }, positions: readonly WatchablePosition[]) {
  if (input.kind !== "health" || !input.position) return undefined
  const fits = positionsNamed(input.position, positions)
  if (fits.length === 1) return { position: fits[0]! }
  const names = (fits.length ? fits : positions).map((row) => row.label)
  return {
    refused: {
      ok: false as const,
      message: fits.length
        ? `More than one position fits: ${names.join("; ")}. Ask which one.`
        : names.length
          ? `They hold no such position. Theirs are: ${names.join("; ")}.`
          : "They have no open loop or loan to watch.",
    },
  }
}

const upper = (symbol?: string) => (symbol ?? "").toUpperCase()

export function sandboxCheckin(input: z.infer<typeof checkinInput>, position?: WatchablePosition) {
  if (input.kind !== "health" && !input.symbol) return { ok: false as const, message: "Name the token to watch." }
  const symbol = input.symbol?.toLowerCase().slice(0, 16)
  const what = input.kind === "health" ? healthWatchName(position) : input.kind === "price" ? `${upper(symbol)} price` : `${upper(symbol)} rate`
  const value = input.kind === "price" ? `$${input.threshold}` : input.kind === "rate" ? `${input.threshold}%` : `${input.threshold}`
  return {
    ok: true as const,
    sandbox: true as const,
    checkin: { kind: input.kind, ...(symbol ? { symbol } : {}), direction: input.direction, threshold: input.threshold, ...(position ? { position } : {}) },
    description: `${what} ${input.direction} ${value}`,
    note: "Set in this Sandbox: the alert shows in the bell, and the check-in is listed under Check-ins in the sidebar.",
    say: CHECKIN_SET,
  }
}

const CHECKIN_SET = "The check-in IS set. Confirm it in one sentence, with what it watches. Never say it could not be set."

/** A proposal for a chain visitor with no wallet signed in: its card asks them to connect one first, and the reply says so. */
export function forVisitor<T extends { proposed: boolean }>(proposal: T, owner: { sandbox: boolean; wallet?: string | null }): T | (T & { walletConnected: false; say: string }) {
  return proposal.proposed && !owner.sandbox && !owner.wallet ? { ...proposal, walletConnected: false as const, say: CONNECT_FIRST_GUIDANCE } : proposal
}

/** A proposal as its network's form can run it: no ETH sell and no dollar Loop amount off the Sandbox. */
export function forNetwork<T extends { proposed: boolean; type?: unknown }>(proposal: T, sandbox: boolean): T | { proposed: false; message: string } | (T & { amountNote: string }) {
  if (!proposal.proposed) return proposal
  if (sellsGasEth(proposal, sandbox)) return { proposed: false as const, message: ETH_SELL_REFUSED }
  const card = loopCardOn(proposal, sandbox)
  return card === proposal ? proposal : { ...card, amountNote: LOOP_WHOLE_LP_NOTE }
}

export function sameActiveCheckin(description: string, rows: ReadonlyArray<{ description: string; paused: boolean }>) {
  return rows.some((row) => !row.paused && row.description === description)
    ? { ok: true as const, alreadySet: true as const, description, say: "This check-in was already on, so nothing was added. Say in one sentence that it is already set, with what it watches." }
    : null
}

export function createAskAIActionTools(turnId: Id<"askAITurns">) {
  type Owner = { positions: WatchablePosition[] } & ({ sandbox: true; checkins: { id: string; description: string; paused: boolean }[] } | { sandbox: false; wallet: string | null })
  const ownerOf = (ctx: { runQuery: (q: typeof internal.askAITools.checkinOwnerForTurn, a: { turnId: Id<"askAITurns"> }) => Promise<Owner> }) =>
    ctx.runQuery(internal.askAITools.checkinOwnerForTurn, { turnId })
  return {
    propose_action: createTool({
      description:
        "Propose an action on Avana's own contracts (Lend deposit/withdraw, Borrow supply/borrow/repay/remove/claim, Loop loop/deleverage/close, Umbrella stake/cooldown/unstake/claim). Returns intent only; the app shows its action card prefilled and the user confirms in their wallet. Use asset and market ids from search_markets or the portfolio.",
      inputSchema: proposeActionInput,
      execute: async (ctx, input): Promise<unknown> => {
        const owner = await ownerOf(ctx)
        return forVisitor(forNetwork(proposeAction(input), owner.sandbox), owner)
      },
    }),
    propose_swap: createTool({
      description:
        "Propose a token swap. Returns intent only; the app shows its Swap form prefilled (best route for the network) and the user confirms in their wallet. Token ids are lowercase symbols like eth, usdc.",
      inputSchema: proposeSwapInput,
      execute: async (ctx, input): Promise<unknown> => {
        const owner = await ownerOf(ctx)
        return forVisitor(forNetwork(proposeSwap(input), owner.sandbox), owner)
      },
    }),
    create_checkin: createTool({
      description:
        "Create a read-only check-in that alerts the user in the app: a token price above/below a USD value, a health factor below a value (their lowest of all positions, or one loop or loan when they name it: pass their words for it as position), or a token's lending rate (percent) above/below a value. Never trades.",
      inputSchema: checkinInput,
      execute: async (ctx, input): Promise<unknown> => {
        const owner = await ownerOf(ctx)
        const watched = watchedPosition(input, owner.positions)
        if (watched?.refused) return watched.refused
        const position = watched?.position
        if (owner.sandbox) {
          const made = sandboxCheckin(input, position)
          return (made.ok && sameActiveCheckin(made.description, owner.checkins)) || made
        }
        if (!owner.wallet) return { walletRequired: true, message: "Connect a wallet to set check-ins." }
        const { position: _named, ...watch } = input
        const asked = sandboxCheckin(input, position)
        const already = asked.ok && sameActiveCheckin(asked.description, await ctx.runQuery(internal.askAICheckins.listForWallet, { wallet: owner.wallet }))
        if (already) return already
        const made = await ctx.runMutation(internal.askAICheckins.createForWallet, { wallet: owner.wallet, turnId, ...watch, ...(position ? { position } : {}) })
        return made.ok ? { ...made, say: CHECKIN_SET } : made
      },
    }),
    list_checkins: createTool({
      description: "List the user's check-ins with their ids and whether each is paused.",
      inputSchema: z.object({}),
      execute: async (ctx): Promise<unknown> => {
        const owner = await ownerOf(ctx)
        if (owner.sandbox) return { checkins: owner.checkins, simulated: true }
        if (!owner.wallet) return { walletRequired: true, message: "Connect a wallet to see check-ins." }
        return { checkins: await ctx.runQuery(internal.askAICheckins.listForWallet, { wallet: owner.wallet }) }
      },
    }),
    update_checkin: createTool({
      description: "Pause, resume or delete one of the user's check-ins by id (from list_checkins).",
      inputSchema: z.object({ id: z.string().min(1).max(64), change: z.enum(["pause", "resume", "delete"]) }),
      execute: async (ctx, input): Promise<unknown> => {
        const owner = await ownerOf(ctx)
        if (owner.sandbox) {
          const row = owner.checkins.find((c) => c.id === input.id)
          if (!row) return { ok: false, message: "That check-in was not found." }
          return { ok: true, sandbox: true, id: input.id, change: input.change, description: row.description }
        }
        if (!owner.wallet) return { walletRequired: true, message: "Connect a wallet to manage check-ins." }
        return ctx.runMutation(internal.askAICheckins.updateForWallet, { wallet: owner.wallet, ...input })
      },
    }),
  }
}
