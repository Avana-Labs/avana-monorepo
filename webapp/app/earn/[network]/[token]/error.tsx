"use client"

import { useEffect } from "react"
import { RouteErrorFallback } from "@/app/components/route-error-fallback"

export default function MarketDetailError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") console.error(error)
  }, [error])

  // An Earn page leads back to Earn, as the /earn boundary does, never to Portfolio.
  return <RouteErrorFallback onRetry={reset} error={error} homeHref="/earn" homeLabel="Back to Earn" />
}
