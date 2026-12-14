"use client"

import { useState } from "react"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { UmbrellaProvider, useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { UmbrellaSidebar } from "./_detail/UmbrellaSidebar"
import { SandboxUmbrellaBoundary } from "./sandbox-umbrella-boundary"

export function chainUmbrellaDeployments(): UmbrellaDeployment[] {
  try {
    return umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    return []
  }
}

type CardProps = { tab?: UmbrellaActionKind; asset?: string; amount?: string }

function UmbrellaCardBody({ tab = "stake", asset, amount }: CardProps) {
  const { entries } = useUmbrella()
  const [picked, setPicked] = useState("")
  const linked = asset ? entries.find((entry) => entry.market?.symbol.toUpperCase() === asset)?.id : undefined
  const marketId = entries.some((entry) => entry.id === picked) ? picked : (linked ?? entries[0]?.id ?? "")
  return <UmbrellaSidebar marketId={marketId} onMarketChange={setPicked} initialTab={tab} initialAmount={amount} />
}

/** Whether this deployment can show the Umbrella card: always in Sandbox, else when Umbrella is configured. */
export function umbrellaCardAvailable(): boolean {
  return isSandboxPage() || chainUmbrellaDeployments().length > 0
}

/**
 * The Umbrella page's action card on its own, for Ask AI: opened on a tab and reserve, with the amount filled in. It
 * brings its own Umbrella provider (the Sandbox one on Sandbox pages), so its main button runs the same one-prompt
 * flow as /umbrella.
 */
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
