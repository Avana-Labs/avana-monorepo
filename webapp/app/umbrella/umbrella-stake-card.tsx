"use client"

import { useState } from "react"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { UmbrellaProvider, useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { UmbrellaSidebar } from "./_detail/UmbrellaSidebar"
import { SandboxUmbrellaBoundary } from "./sandbox-umbrella-boundary"
import { chainUmbrellaDeployments } from "./umbrella-card-available"

type CardProps = { tab?: UmbrellaActionKind; asset?: string; amount?: string }

function UmbrellaCardBody({ tab = "stake", asset, amount }: CardProps) {
  const { entries } = useUmbrella()
  const [picked, setPicked] = useState("")
  const linked = asset ? entries.find((entry) => entry.market?.symbol.toUpperCase() === asset)?.id : undefined
  const marketId = entries.some((entry) => entry.id === picked) ? picked : (linked ?? entries[0]?.id ?? "")
  return <UmbrellaSidebar marketId={marketId} onMarketChange={setPicked} initialTab={tab} initialAmount={amount} />
}

export function UmbrellaStakeCard(props: CardProps) {
  const [deployments] = useState(() => (isSandboxPage() ? [] : chainUmbrellaDeployments()))
  if (isSandboxPage()) {
    return (
      <SandboxUmbrellaBoundary>
        <UmbrellaCardBody {...props} />
      </SandboxUmbrellaBoundary>
    )
  }
  if (!deployments.length) return null
  return (
    <UmbrellaProvider deployments={deployments}>
      <UmbrellaCardBody {...props} />
    </UmbrellaProvider>
  )
}
