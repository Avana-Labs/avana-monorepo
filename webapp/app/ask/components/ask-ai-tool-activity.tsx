"use client"

import { brandAsset } from "@/app/lib/brand-assets"
import { useState } from "react"
import type { ThreadMessage } from "@assistant-ui/react"
import { ChevronRight, LoaderCircle, X } from "lucide-react"
import { DrawnCheck } from "@/app/components/motion/drawn-check"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { ShimmerLabel } from "@/lib/surfaces"
import { localIconSrc } from "@/app/lib/local-asset-icons"

export type AskAIToolStep = { id: string; name: string; state: "running" | "done" | "failed" }

type Source = "avana" | "aave" | "uniswap" | "web"

const SOURCE: Record<Source, { label: string; icon?: string }> = {
  avana: { label: "Avana", icon: brandAsset("/avana-icon-32.png") },
  aave: { label: "Aave", icon: localIconSrc("/asset-icons/aave.png") },
  uniswap: { label: "Uniswap", icon: localIconSrc("/asset-icons/uni.png") },
  web: { label: "Web" },
}

const TOOLS: Record<string, { label: string; source: Source }> = {
  read_portfolio: { label: "Read your wallet", source: "avana" },
  read_engine_snapshot: { label: "Read market data", source: "avana" },
  read_borrow_capacity: { label: "Checked your borrow limit", source: "avana" },
  read_position_risk: { label: "Checked your health factor", source: "avana" },
  simulate_borrow: { label: "Simulated the borrow", source: "avana" },
  stress_position: { label: "Stress-tested your positions", source: "avana" },
  search_markets: { label: "Searched markets", source: "avana" },
  read_pool_metrics: { label: "Read pool data", source: "avana" },
  read_activity: { label: "Read your activity", source: "avana" },
  search_avana_knowledge: { label: "Searched Avana docs", source: "avana" },
  create_checkin: { label: "Set a check-in", source: "avana" },
  list_checkins: { label: "Read your check-ins", source: "avana" },
  update_checkin: { label: "Updated a check-in", source: "avana" },
  propose_action: { label: "Prepared the action", source: "avana" },
  propose_swap: { label: "Got a swap quote", source: "uniswap" },
  get_aave_guide: { label: "Read Aave docs", source: "aave" },
  get_apy_history: { label: "Read APY history", source: "aave" },
  get_emode_categories: { label: "Read E-Mode categories", source: "aave" },
  get_governance_proposal: { label: "Read a governance proposal", source: "aave" },
  search_governance_proposals: { label: "Searched governance", source: "aave" },
  get_proposal_votes: { label: "Read proposal votes", source: "aave" },
  get_hubs: { label: "Read Aave hubs", source: "aave" },
  get_chains: { label: "Read Aave chains", source: "aave" },
  get_reserve_details: { label: "Read reserve details", source: "aave" },
  get_user_rewards: { label: "Read your Aave rewards", source: "aave" },
  read_aave_positions: { label: "Read your Aave positions", source: "aave" },
  read_aave_preview: { label: "Previewed it on Aave", source: "aave" },
  web_search: { label: "Searched the web", source: "web" },
}

const WEB_SEARCH = "web_search"
/** The status line's words while the model searches the web. */
export const SEARCHING_WEB = "Searching the web"

export function toolStepsFromParts(parts: unknown): AskAIToolStep[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((part, index): AskAIToolStep[] => {
    if (!part || typeof part !== "object") return []
    const { type, state, toolCallId } = part as { type?: unknown; state?: unknown; toolCallId?: unknown }
    if (typeof type !== "string" || !type.startsWith("tool-")) return []
    const name = type.slice("tool-".length)
    return [
      {
        id: typeof toolCallId === "string" ? toolCallId : `${name}-${index}`,
        name,
        state: state === "output-available" ? "done" : state === "output-error" ? "failed" : "running",
      },
    ]
  })
}

function SourceChip({ source }: { source: Source }) {
  const { label, icon } = SOURCE[source]
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/70 bg-background px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground">
      {icon ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={icon} alt="" width={12} height={12} className="size-3 rounded-full object-contain" />
      ) : null}
      {label}
    </span>
  )
}

function StepMark({ state }: { state: AskAIToolStep["state"] }) {
  if (state === "running") return <LoaderCircle aria-hidden className="size-3.5 animate-spin text-brand" />
  if (state === "failed") return <X aria-hidden className="size-3.5 text-muted-foreground" />
  return <DrawnCheck drawn drawIn className="size-3.5 text-brand" strokeWidth={2.6} />
}

export function AskAIToolActivity({ steps, streaming }: { steps: readonly AskAIToolStep[]; streaming: boolean }) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<boolean | null>(null)
  const working = steps.some((step) => step.state === "running")
  const searching = steps.some((step) => step.state === "running" && step.name === WEB_SEARCH)
  const open = opened ?? (streaming || working)
  if (steps.length === 0) return null
  const title = searching
    ? t(SEARCHING_WEB)
    : working
      ? t("Using tools…")
      : steps.length === 1
        ? t("Used 1 tool")
        : t("Used {count} tools").replace("{count}", String(steps.length))

  return (
    <div data-testid="ask-ai-tool-activity" className="text-[14px] leading-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpened(!open)}
        className="inline-flex max-w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
      >
        {working ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-brand" /> : null}
        <ShimmerLabel key={title} active={searching} className="text-swap-in min-w-0 truncate">
          {title}
        </ShimmerLabel>
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-200 rtl:-scale-x-100", open && "rotate-90 rtl:-rotate-90")} />
      </button>
      {/* Rows fold with a grid-rows transition, so the line's height moves smoothly. */}
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <ol className="ml-1.5 min-h-0 overflow-hidden border-l border-border/70 pl-3">
          {steps.map((step) => {
            const tool = TOOLS[step.name]
            return (
              <li key={step.id} className="text-swap-in flex items-center gap-2 py-1 first:mt-1.5 last:mb-0.5">
                <StepMark state={step.state} />
                <span className="min-w-0 truncate text-muted-foreground">
                  {t(step.name === WEB_SEARCH && step.state === "running" ? SEARCHING_WEB : (tool?.label ?? "Used a tool"))}
                </span>
                <SourceChip source={tool?.source ?? "avana"} />
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}

/** One planned step of a multi-step ask, with where it stands: run ("done"), running, still to come, or left out once the answer ended. */
export type AskAIPlanStep = { tool: string; state: "done" | "running" | "pending" | "skipped" }

/** A plan step's name before it runs, as the plan reads it. */
const PLAN_LABELS: Record<string, string> = {
  read_portfolio: "Read your positions",
  read_position_risk: "Check your health factor",
  read_borrow_capacity: "Check your borrow limit",
  read_engine_snapshot: "Read market data",
  simulate_borrow: "Simulate the borrow",
  stress_position: "Stress-test your positions",
  search_markets: "Compare markets",
  read_activity: "Read your activity",
  propose_action: "Prepare the action",
  propose_swap: "Get a swap quote",
}

/** Where each planned step stands: from the server's plan (a step read ahead is done) and the tool calls the answer streams. */
export function planStepsFrom(
  plan: unknown,
  calls: readonly AskAIToolStep[],
  ended: boolean,
): AskAIPlanStep[] {
  if (!Array.isArray(plan)) return []
  return plan.flatMap((entry): AskAIPlanStep[] => {
    const { tool, done } = (entry && typeof entry === "object" ? entry : {}) as { tool?: unknown; done?: unknown }
    if (typeof tool !== "string" || !PLAN_LABELS[tool]) return []
    const call = calls.filter((step) => step.name === tool)
    const state =
      done === true || call.some((step) => step.state === "done")
        ? "done"
        : call.some((step) => step.state === "running")
          ? "running"
          : ended
            ? "skipped"
            : "pending"
    return [{ tool, state }]
  })
}

function PlanMark({ state }: { state: AskAIPlanStep["state"] }) {
  if (state === "done") return <DrawnCheck drawn drawIn className="size-3.5 text-brand" strokeWidth={2.6} />
  if (state === "running") return <LoaderCircle aria-hidden className="size-3.5 animate-spin text-brand" />
  return <span aria-hidden className={cn("size-3.5 rounded-full border", state === "skipped" ? "border-border/60" : "border-muted-foreground/50")} />
}

/** A multi-step ask's plan: its steps listed before they run, ticked off as each one finishes. Open while it runs, folded after. */
export function AskAIPlanChecklist({ steps, streaming }: { steps: readonly AskAIPlanStep[]; streaming: boolean }) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<boolean | null>(null)
  if (steps.length === 0) return null
  const done = steps.filter((step) => step.state === "done").length
  const open = opened ?? streaming
  return (
    <div data-testid="ask-ai-plan" className="text-[14px] leading-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpened(!open)}
        className="inline-flex max-w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="min-w-0 truncate">{t("Plan")}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground/80">{`${done}/${steps.length}`}</span>
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-200 rtl:-scale-x-100", open && "rotate-90 rtl:-rotate-90")} />
      </button>
      <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <ol className="ml-1.5 min-h-0 overflow-hidden border-l border-border/70 pl-3">
          {steps.map((step) => (
            <li key={step.tool} data-state={step.state} className="flex items-center gap-2 py-1 first:mt-1.5 last:mb-0.5">
              <PlanMark state={step.state} />
              <span className={cn("min-w-0 truncate", step.state === "done" || step.state === "running" ? "text-foreground" : "text-muted-foreground", step.state === "skipped" && "opacity-60")}>
                {t(PLAN_LABELS[step.tool]!)}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

/** The running turn's plan on the answer being written, its steps ticked as the answer's tool calls finish. */
export function withRunningPlan(
  messages: readonly ThreadMessage[],
  promptMessageId: string | undefined,
  plan: unknown,
): readonly ThreadMessage[] {
  if (!promptMessageId || !Array.isArray(plan) || plan.length === 0) return messages
  const promptIndex = messages.findIndex((message) => message.role === "user" && message.id === promptMessageId)
  if (promptIndex < 0) return messages
  const answerIndex = messages.findIndex((message, index) => index > promptIndex && message.role === "assistant")
  const answer = messages[answerIndex]
  if (!answer || answer.status?.type !== "running") return messages
  if (answer.content.some((part) => part.type === "data" && part.name === "plan")) return messages
  const toolPart = answer.content.find((part) => part.type === "data" && part.name === "tool-activity")
  const steps = planStepsFrom(plan, toolPart?.type === "data" ? (toolPart.data as AskAIToolStep[]) : [], false)
  if (!steps.length) return messages
  const at = answer.content.findIndex((part) => !(part.type === "data" && part.name === "reasoning"))
  const content = [...answer.content]
  content.splice(at < 0 ? content.length : at, 0, { type: "data", name: "plan", data: steps })
  return messages.map((message, index) => (index === answerIndex ? ({ ...answer, content } as ThreadMessage) : message))
}

/** The running turn's plan row holds a web step that is not done yet: the model is searching the web right now. */
export function searchesWebNow(plan: unknown): boolean {
  return (
    Array.isArray(plan) &&
    plan.some((entry) => {
      const { tool, done } = (entry && typeof entry === "object" ? entry : {}) as { tool?: unknown; done?: unknown }
      return tool === WEB_SEARCH && done !== true
    })
  )
}

/** While the model searches the web, the answer being written says so: its status line reads "Searching the web". */
export function withWebSearchStatus(
  messages: readonly ThreadMessage[],
  promptMessageId: string | undefined,
  plan: unknown,
): readonly ThreadMessage[] {
  if (!promptMessageId || !searchesWebNow(plan)) return messages
  const promptIndex = messages.findIndex((message) => message.role === "user" && message.id === promptMessageId)
  if (promptIndex < 0) return messages
  const answerIndex = messages.findIndex((message, index) => index > promptIndex && message.role === "assistant")
  const answer = messages[answerIndex]
  if (!answer || answer.status?.type !== "running") return messages
  const metadata = { ...answer.metadata, custom: { ...answer.metadata?.custom, searchingWeb: true } }
  return messages.map((message, index) => (index === answerIndex ? ({ ...answer, metadata } as ThreadMessage) : message))
}
