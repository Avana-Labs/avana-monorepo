"use client"

import { useConvexAuth, useQuery } from "convex/react"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { ArrowUpRight } from "@/app/components/icons"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The wallet's in-flight transactions, shown only while one is pending: sent but not mined ("pending"), or mined but
 * not yet in the indexed Activity list ("included", which services/convex moves on to "confirmed" after its grace
 * window). Finished transactions, approvals included, belong to Activity, so they leave this list.
 */
export function PendingTransactions({ walletId }: { walletId: string }) {
  return hasConvexClient && isAddress(walletId, { strict: false }) ? <PendingList wallet={walletId} /> : null
}

function PendingList({ wallet }: { wallet: string }) {
  const { isAuthenticated } = useConvexAuth()
  const intents = useQuery(api.intents.listForWallet, isAuthenticated ? { wallet } : "skip")
  const { t } = useTranslation()
  const pending = intents?.filter((intent) => intent.status === "pending" || intent.status === "included")
  if (!pending?.length) return null
  return (
    <ul
      aria-label={t("Transactions")}
      aria-live="polite"
      className="mt-6 divide-y divide-border overflow-hidden rounded-radius-md border border-border"
    >
      {pending.map(({ chainId, txHash, href, status }) => {
        const body = (
          <>
            <span className="relative flex size-2.5 shrink-0" aria-hidden>
              {status === "pending" ? (
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand/60" />
              ) : null}
              <span
                className={
                  status === "pending"
                    ? "relative inline-flex size-2.5 rounded-full bg-brand"
                    : "relative inline-flex size-2.5 rounded-full bg-success"
                }
              />
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 tracking-[-0.02em] text-foreground">
              {status === "pending" ? t("Pending") : t("Confirmed")}
            </span>
            <span className="shrink-0 font-data text-[13px] tabular-nums text-muted-foreground" title={txHash}>
              {`${txHash.slice(0, 6)}...${txHash.slice(-4)}`}
            </span>
            {href ? <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
          </>
        )
        return (
          <li key={`${chainId}:${txHash}`}>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 px-3.5 py-3.5 transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40"
              >
                {body}
              </a>
            ) : (
              <div className="flex items-center gap-3 px-3.5 py-3.5">{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
