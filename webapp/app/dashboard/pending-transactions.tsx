"use client"

import { useConvexAuth, useQuery } from "convex/react"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"

export function PendingTransactions({ walletId }: { walletId: string }) {
  return hasConvexClient && isAddress(walletId, { strict: false }) ? <PendingList wallet={walletId} /> : null
}

function PendingList({ wallet }: { wallet: string }) {
  const { isAuthenticated } = useConvexAuth()
  const intents = useQuery(api.intents.listForWallet, isAuthenticated ? { wallet } : "skip")
  const { t } = useTranslation()
  const pending = intents?.filter((intent) =>
    intent.status === "pending" || intent.status === "included" ||
    (intent.kind === "approve" && (intent.status === "confirmed" || intent.status === "indexed")),
  )
  if (!pending?.length) return null
  return (
    <ul aria-label={t("Transactions")} aria-live="polite" className="mt-4 space-y-2 text-sm">
      {pending.map(({ chainId, txHash, href, status }) => (
        <li key={`${chainId}:${txHash}`} className="flex items-center justify-between gap-2">
          <span>{status === "pending" ? t("Pending") : t("Confirmed")}</span>
          {href ? (
            <a href={href} target="_blank" rel="noreferrer" title={txHash} className="font-mono underline">
              {txHash.slice(0, 10)}
            </a>
          ) : <code title={txHash}>{txHash.slice(0, 10)}</code>}
        </li>
      ))}
    </ul>
  )
}
