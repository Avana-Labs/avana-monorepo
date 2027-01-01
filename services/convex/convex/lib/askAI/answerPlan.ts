// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v } from "convex/values"

/** One planned step of a multi-step ask: the read or action it runs, and whether it already ran before the answer. */
export type AnswerPlanStep = { tool: string; done?: boolean }

export const answerPlanValidator = v.array(v.object({ tool: v.string(), done: v.optional(v.boolean()) }))

/** The steps a plan may name: Avana's own reads, simulations and actions (each has a plain label in the app). */
const PLANNED_TOOLS = new Set([
  "read_portfolio",
  "read_position_risk",
  "read_borrow_capacity",
  "read_engine_snapshot",
  "simulate_borrow",
  "stress_position",
  "search_markets",
  "read_activity",
  "propose_action",
  "propose_swap",
])

/**
 * The checklist for a multi-step ask ("move my Leverage position to the safest pool"): the route's steps in the order
 * they run, when it has two or more and room to run them. A one-read question has no plan.
 */
export function answerPlan(route: { tools: readonly string[]; maxSteps: number }): AnswerPlanStep[] {
  const tools = [...new Set(route.tools)]
  if (tools.length < 2 || route.maxSteps < 3 || !tools.every((tool) => PLANNED_TOOLS.has(tool))) return []
  return tools.map((tool) => ({ tool }))
}

/** The plan once the answer ran: a step read ahead of the answer, or called while it was written, is done. */
export function settledPlan(plan: readonly AnswerPlanStep[], { readAhead, called }: { readAhead: boolean; called: readonly string[] }): AnswerPlanStep[] {
  return plan.map((step) => (readAhead || step.done || called.includes(step.tool) ? { tool: step.tool, done: true } : { tool: step.tool }))
}

/** The plan of a finished answer: the steps that ran, each done. A step the answer did not need is dropped, so a finished answer never reads "1/2". */
export function finishedPlan(plan: readonly AnswerPlanStep[], ran: { readAhead: boolean; called: readonly string[] }): AnswerPlanStep[] {
  return settledPlan(plan, ran).filter((step) => step.done)
}
