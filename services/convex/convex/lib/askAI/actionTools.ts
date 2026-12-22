// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { createTool } from "@convex-dev/agent"
import { z } from "zod"
import type { Id } from "../../_generated/dataModel"
import { internal } from "../../_generated/api"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"

/**
 * Ask AI's action tools. A proposal is structured intent only (what, which asset, how much, where): never calldata,
 * never a signature. The chat shows the app's own action card or Swap form prefilled from it, and the user's wallet
 * confirms. Check-ins are read-only watches; they alert and never trade.
 */
export const ACTION_PROPOSAL_KINDS = {
  lend: ["deposit", "withdraw"],
  borrow: ["supply", "borrow", "repay", "remove", "claim"],
  loop: ["loop", "deleverage", "close"],
  // The Umbrella card's four tabs (webapp/app/lib/umbrella/tab-param.ts UMBRELLA_TABS).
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

export function createAskAIActionTools(turnId: Id<"askAITurns">) {
  const walletOf = async (ctx: { runQuery: (q: typeof internal.askAITools.aaveWalletForTurn, a: { turnId: Id<"askAITurns"> }) => Promise<string | null> }) =>
    ctx.runQuery(internal.askAITools.aaveWalletForTurn, { turnId })
  return {
    propose_action: createTool({
      description:
        "Propose an action on Avana's own contracts (Lend deposit/withdraw, Borrow supply/borrow/repay/remove/claim, Loop loop/deleverage/close, Umbrella stake/cooldown/unstake/claim). Returns intent only; the app shows its action card prefilled and the user confirms in their wallet. Use asset and market ids from search_markets or the portfolio.",
      inputSchema: proposeActionInput,
      execute: async (_ctx, input): Promise<unknown> => proposeAction(input),
    }),
    propose_swap: createTool({
      description:
        "Propose a token swap. Returns intent only; the app shows its Swap form prefilled (best route for the network) and the user confirms in their wallet. Token ids are lowercase symbols like eth, usdc.",
      inputSchema: proposeSwapInput,
      execute: async (_ctx, input): Promise<unknown> => proposeSwap(input),
    }),
    create_checkin: createTool({
      description:
        "Create a read-only check-in that alerts the user in the app: a token price above/below a USD value, their lowest health factor below a value, or a token's lending rate (percent) above/below a value. Never trades.",
      inputSchema: z.object({
        kind: z.enum(["price", "health", "rate"]),
        symbol: z.string().min(1).max(16).optional(),
        direction: z.enum(["above", "below"]),
        threshold: z.number().finite(),
      }),
      execute: async (ctx, input): Promise<unknown> => {
        const wallet = await walletOf(ctx)
        if (!wallet) return { walletRequired: true, message: "Connect a wallet to set check-ins." }
        return ctx.runMutation(internal.askAICheckins.createForWallet, { wallet, ...input })
      },
    }),
    list_checkins: createTool({
      description: "List the user's check-ins with their ids and whether each is paused.",
      inputSchema: z.object({}),
      execute: async (ctx): Promise<unknown> => {
        const wallet = await walletOf(ctx)
        if (!wallet) return { walletRequired: true, message: "Connect a wallet to see check-ins." }
        return { checkins: await ctx.runQuery(internal.askAICheckins.listForWallet, { wallet }) }
      },
    }),
    update_checkin: createTool({
      description: "Pause, resume or delete one of the user's check-ins by id (from list_checkins).",
      inputSchema: z.object({ id: z.string().min(1).max(64), change: z.enum(["pause", "resume", "delete"]) }),
      execute: async (ctx, input): Promise<unknown> => {
        const wallet = await walletOf(ctx)
        if (!wallet) return { walletRequired: true, message: "Connect a wallet to manage check-ins." }
        return ctx.runMutation(internal.askAICheckins.updateForWallet, { wallet, ...input })
      },
    }),
  }
}
