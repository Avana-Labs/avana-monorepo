import type { ComponentType } from "react"
import { Code2, PieChart, Sparkles, SunMedium, TrendingUp } from "@/app/components/icons"

export type AskAISuggestion = {
  icon: ComponentType<{ className?: string }>
  label: string
  prompt: string
}

// Single source of truth for the starter prompts. The thread renders these as
// labeled pills; the page-client derives the runtime `suggestions` adapter list
// from the same array so the two never drift.
export const ASK_AI_SUGGESTIONS: readonly AskAISuggestion[] = [
  { icon: SunMedium, label: "Markets", prompt: "Find ETH/USDC markets" },
  { icon: Code2, label: "Positions", prompt: "Analyze my positions" },
  { icon: TrendingUp, label: "Borrow", prompt: "How much can I borrow?" },
  { icon: PieChart, label: "Risk", prompt: "What is my health factor?" },
  { icon: Sparkles, label: "Stress test", prompt: "What if ETH falls 20%?" },
]
