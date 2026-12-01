"use client"

import { useEffect } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { setRouterAddresses, type RouterAddresses } from "./router-addresses"

function RoutersQuery() {
  const routers = useQuery(api.deployments.routers, {})
  useEffect(() => {
    if (routers !== undefined) setRouterAddresses(routers as RouterAddresses[])
  }, [routers])
  return null
}

/** Loads every chain's Avana routers from Convex (`deployments.routers`), the manifest's `routers` section. */
export function RoutersSync() {
  return hasConvexClient ? <RoutersQuery /> : null
}
