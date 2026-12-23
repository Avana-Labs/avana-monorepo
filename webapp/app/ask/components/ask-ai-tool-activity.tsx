"use client"

import { useState } from "react"
import { LoaderCircle, X } from "lucide-react"
import { DrawnCheck, MenuChevron } from "@/app/components/motion/drawn-check"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/** One tool call of an answer, as the stream reports it. */
export type AskAIToolStep = { id: string; name: string; state: "running" | "done" | "failed" }

type Source = "avana" | "aave" | "uniswap" | "web"

const SOURCE: Record<Source, { label: string; icon?: string }> = {
  avana: { label: "Avana", icon: "/avana-icon-32.png" },
  aave: { label: "Aave", icon: "/asset-icons/aave.png" },
  uniswap: { label: "Uniswap", icon: "/asset-icons/uni.png" },
  web: { label: "Web" },
}

/** Each tool's plain-words line and where it reads from. Unknown tools still show, as "Used a tool". */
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

/** The tool calls in a streamed answer's parts (`tool-<name>`), in order, with where each stands. */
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

/**
 * What Ask AI looked at for this answer: each tool it called on Avana, Aave or Uniswap, a spinner while it runs and a
 * tick once it has answered. Open while the answer is being written; a finished answer folds it to one line.
 */
export function AskAIToolActivity({ steps, streaming }: { steps: readonly AskAIToolStep[]; streaming: boolean }) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<boolean | null>(null)
  const working = steps.some((step) => step.state === "running")
  const open = opened ?? (streaming || working)
  if (steps.length === 0) return null
  const sources = [...new Set(steps.map((step) => TOOLS[step.name]?.source ?? "avana"))]
  const title = working
    ? t("Using tools…")
    : steps.length === 1
      ? t("Used 1 tool")
      : t("Used {count} tools").replace("{count}", String(steps.length))

  return (
    <div
      data-testid="ask-ai-tool-activity"
      className="max-w-md overflow-hidden rounded-radius-md border border-border/70 bg-card text-[13px]"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpened(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-muted-foreground transition-colors hover:text-foreground"
      >
        {working ? (
          <LoaderCircle aria-hidden className="size-3.5 animate-spin text-brand" />
        ) : (
          <DrawnCheck drawn drawIn className="size-3.5 text-brand" strokeWidth={2.6} />
        )}
        <span key={title} className="text-swap-in min-w-0 flex-1 truncate">
          {title}
        </span>
        <span className="flex items-center gap-1 max-sm:hidden">
          {sources.map((source) => (
            <SourceChip key={source} source={source} />
          ))}
        </span>
        <MenuChevron className="size-3.5" />
      </button>
      {/* Rows fold with a grid-rows transition, so the card's height moves smoothly. */}
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <ol className="min-h-0 overflow-hidden">
          {steps.map((step) => {
            const tool = TOOLS[step.name]
            return (
              <li
                key={step.id}
                className="text-swap-in flex items-center gap-2.5 border-t border-border/50 px-3 py-2"
              >
                <StepMark state={step.state} />
                <span className="min-w-0 flex-1 truncate text-foreground/85">{t(tool?.label ?? "Used a tool")}</span>
                <SourceChip source={tool?.source ?? "avana"} />
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
