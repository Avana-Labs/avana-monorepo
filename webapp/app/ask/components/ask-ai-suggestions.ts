import type { ComponentType } from "react"
import { CircleDollarSign, Globe, Shield, TrendingUp, Wallet } from "@/app/components/icons"

export type AskAISuggestion = {
  icon: ComponentType<{ className?: string }>
  label: string
  prompt: string
}

// Single source of truth for the starter prompts: one row of labelled pills under the composer. The page-client derives the runtime `suggestions` list from the same array, so the two never drift.
export const ASK_AI_SUGGESTIONS: readonly AskAISuggestion[] = [
  { icon: Globe, label: "Markets", prompt: "Find GHO markets" },
  { icon: Wallet, label: "Positions", prompt: "Analyze my positions" },
  { icon: CircleDollarSign, label: "Borrow", prompt: "How much can I borrow?" },
  { icon: TrendingUp, label: "Charts", prompt: "Chart ETH, 30 days" },
  { icon: Shield, label: "Stress test", prompt: "What if ETH falls 20%?" },
]

// A visitor on a real network with no wallet signed in: only starters that answer without one.
export const ASK_AI_GUEST_SUGGESTIONS: readonly AskAISuggestion[] = [
  { icon: Globe, label: "Markets", prompt: "Find GHO markets" },
  { icon: CircleDollarSign, label: "Earn", prompt: "Best place to earn on USDC" },
  { icon: TrendingUp, label: "Charts", prompt: "Chart ETH, 30 days" },
]

export const askAISuggestionsFor = (guest: boolean): readonly AskAISuggestion[] => (guest ? ASK_AI_GUEST_SUGGESTIONS : ASK_AI_SUGGESTIONS)
