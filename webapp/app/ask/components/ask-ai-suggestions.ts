import type { ComponentType } from "react"
import { CircleDollarSign, Globe, Shield, TrendingUp, Wallet } from "@/app/components/icons"

export type AskAISuggestion = {
  icon: ComponentType<{ className?: string }>
  label: string
  prompt: string
}

// Single source of truth for the starter prompts: one row of labelled pills under the composer. The page-client derives
// the runtime `suggestions` list from the same array, so the two never drift. Labels and prompts are translation keys.
export const ASK_AI_SUGGESTIONS: readonly AskAISuggestion[] = [
  { icon: Globe, label: "Markets", prompt: "Find GHO markets" },
  { icon: Wallet, label: "Positions", prompt: "Analyze my positions" },
  { icon: CircleDollarSign, label: "Borrow", prompt: "How much can I borrow?" },
  { icon: TrendingUp, label: "Charts", prompt: "Chart ETH, 30 days" },
  { icon: Shield, label: "Stress test", prompt: "What if ETH falls 20%?" },
]

/** The starter pill (the loading view copies it so nothing shifts). */
export const ASK_AI_CHIP_CLASS =
  "flex h-auto shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border/60 px-3.5 py-1.5 text-[14px] font-normal leading-5 text-foreground transition-colors hover:bg-muted"
/** The starter row: one line that scrolls sideways on a phone (its ends fade), wrapped and centred from sm. */
export const ASK_AI_STARTER_ROW_CLASS =
  "flex w-full gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-sm:[mask-image:linear-gradient(to_right,transparent,black_16px,black_calc(100%-16px),transparent)] sm:flex-wrap sm:justify-center"
