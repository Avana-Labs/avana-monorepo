"use client"

import { useState } from "react"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { HomeSwapAction } from "@/app/components/home/home-swap-action"
import type { ActionStage } from "@/app/lib/action-system/contracts"

/** The Swap page: the Trade card's own Swap form in the frame every action page has (its step bar, title and Close). */
export function SwapTradeCard({
  initialFrom,
  initialTo,
  returnHref,
}: {
  initialFrom?: string
  initialTo?: string
  returnHref: string
}) {
  const [stage, setStage] = useState<ActionStage>("configure")
  return (
    <ActionPageShell title="Swap" closeHref={returnHref} flowHeaderStage={stage} flowHeaderHasSelectStep={false}>
      <HomeSwapAction initialFrom={initialFrom} initialTo={initialTo} returnHref={returnHref} onStageChange={setStage} />
    </ActionPageShell>
  )
}
