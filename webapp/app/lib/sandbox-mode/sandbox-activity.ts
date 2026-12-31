"use client"

import { useMemo } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { useSteadyFigures } from "@/app/portfolio-2/use-steady-figures"
import { SANDBOX_WALLET_ADDRESS } from "./identity"

const sandboxActivityRef = makeFunctionReference<"query">("sandbox/transactions:getActivity")

export type SandboxActivityItem = {
  id: string
  product: string
  kind: string
  status: string
  amountUsd: number
  marketSlug: string | null
  hash: string
  at: number
}

/** The most rows the engine returns. */
const SANDBOX_ACTIVITY_LIMIT = 200

const NO_ROWS: PortfolioActivityRow[] = []

function symbolOf(part: string): string {
  const meta = getTokenIconMeta(part)
  return meta.iconUrl ? meta.symbol : part.toUpperCase()
}

function pairLabel(slug: string): string {
  const parts = slug.split("--")[0]!.split(/[-_]/).filter(Boolean)
  return parts.length >= 2 ? `${symbolOf(parts[0]!)} / ${symbolOf(parts[1]!)}` : symbolOf(parts[0] ?? slug)
}

function tokenLabel(slug: string): string {
  return symbolOf(slug.split(":").at(-1)!.split("--")[0]!)
}

type Mapped = Pick<PortfolioActivityRow, "product" | "kind" | "primaryLabel">

function mapKind(item: SandboxActivityItem): Mapped | null {
  const slug = item.marketSlug ?? ""
  switch (item.product) {
    case "multiply": {
      const kind = item.kind === "deleverage" ? "deleverage" : item.kind === "close" ? "close" : item.kind === "liquidate" ? "liquidation" : "loop"
      return { product: "pool", kind, primaryLabel: pairLabel(slug) }
    }
    case "lend":
      if (item.kind === "deposit") return { product: "lend", kind: "supply", primaryLabel: tokenLabel(slug) }
      if (item.kind === "withdraw") return { product: "lend", kind: "withdraw", primaryLabel: tokenLabel(slug) }
      return null
    case "borrow":
      if (item.kind === "deposit") return { product: "pool", kind: "pledge", primaryLabel: pairLabel(slug) }
      if (item.kind === "withdraw") return { product: "pool", kind: "withdraw", primaryLabel: pairLabel(slug) }
      if (item.kind === "claim") return { product: "pool", kind: "claim", primaryLabel: pairLabel(slug) }
      if (item.kind === "addLiquidity") return { product: "pool", kind: "addLiquidity", primaryLabel: pairLabel(slug) }
      if (item.kind === "borrow" || item.kind === "repay")
        return { product: "borrow", kind: item.kind, primaryLabel: tokenLabel(slug) }
      if (item.kind === "liquidate") return { product: "borrow", kind: "liquidation", primaryLabel: pairLabel(slug) }
      return null
    case "umbrella":
      if (item.kind === "stake" || item.kind === "startCooldown" || item.kind === "unstake" || item.kind === "claim")
        return { product: "lend", kind: item.kind, primaryLabel: tokenLabel(slug || "gho") }
      return null
    case "rewards":
      if (item.kind === "claim") return { product: "rewards", kind: "claim", primaryLabel: "AVA" }
      if (item.kind === "redeem") return { product: "rewards", kind: "redeem", primaryLabel: "AVA" }
      return null
    case "swap":
      return { product: "swap", kind: "swap", primaryLabel: slug ? tokenLabel(slug) : "Swap" }
    case "onboarding":
      if (item.kind !== "starterAssetGrant") return null
      return slug.split("--")[0]!.split(/[-_]/).filter(Boolean).length >= 2
        ? { product: "pool", kind: "grant", primaryLabel: pairLabel(slug) }
        : { product: "wallet", kind: "grant", primaryLabel: tokenLabel(slug) }
    default:
      return null
  }
}

/** The engine's rows as the feed's rows: successful actions only, each keeping its receipt hash. */
export function mapSandboxActivityRows(items: readonly SandboxActivityItem[]): PortfolioActivityRow[] {
  const rows: PortfolioActivityRow[] = []
  for (const item of items) {
    if (item.status !== "success") continue
    const mapped = mapKind(item)
    if (!mapped) continue
    rows.push({
      id: `sandbox:${item.id}`,
      at: new Date(item.at).toISOString(),
      ...mapped,
      status: "confirmed",
      amountUsd: Math.abs(item.amountUsd),
      secondaryLabel: "",
      txHash: item.hash,
      ...(item.marketSlug ? { marketId: item.marketSlug } : {}),
    })
  }
  return rows
}

export function useSandboxActivity(sandbox: boolean): { rows: PortfolioActivityRow[]; loading: boolean } {
  const read = useQuery(sandboxActivityRef, sandbox ? { wallet: SANDBOX_WALLET_ADDRESS, limit: SANDBOX_ACTIVITY_LIMIT } : "skip") as
    | SandboxActivityItem[]
    | undefined
  // A reload paints the tab's last activity (the Portfolio hero's tab copy) while the Sandbox engine starts.
  const live = useMemo(() => ({ items: read ?? NO_ITEMS }), [read])
  const copy = useSteadyFigures(sandbox ? "sandbox-activity" : null, live, read !== undefined, { session: true })
  const items = read ?? (sandbox ? copy?.items : undefined)
  const rows = useMemo(() => (sandbox && items ? mapSandboxActivityRows(items) : NO_ROWS), [items, sandbox])
  return { rows, loading: sandbox && items === undefined }
}

const NO_ITEMS: SandboxActivityItem[] = []
