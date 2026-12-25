"use client"

import { useContext, type ComponentProps } from "react"
import { TokenPricesContext, TokenPricesProvider } from "@/app/lib/prices/token-prices-context"
import { AvanaSessionProviders } from "./avana-session-providers"
import { HomePageWorkspaceRuntime } from "./home-page-workspace-runtime"

export function HomePageGuestRuntime({
  initialMode,
}: {
  initialMode: NonNullable<ComponentProps<typeof HomePageWorkspaceRuntime>["initialMode"]>
}) {
  const initialPrices = useContext(TokenPricesContext)
  return (
    <AvanaSessionProviders>
      <TokenPricesProvider initialPrices={initialPrices}>
        <HomePageWorkspaceRuntime initialMode={initialMode} />
      </TokenPricesProvider>
    </AvanaSessionProviders>
  )
}
