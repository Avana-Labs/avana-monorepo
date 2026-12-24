"use client"

import Link from "next/link"
import { useEffect, useState, type ReactNode } from "react"
import { ExternalLink } from "@/app/components/icons"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"

/**
 * A receipt as its page shows it: every kind names when it happened, as the Loop receipt does (22 Dec review: Swap,
 * Deposit and Pledge receipts had no date). The small receipt leaves the date out, so its page adds it after the rows.
 */
export function withReceiptDate(data: TransactionReceiptData): TransactionReceiptData {
  if (!data.compact || data.dateMs == null || !Number.isFinite(data.dateMs)) return data
  const rows = data.receiptRows ?? []
  if (rows.some((row) => row.id === "date")) return data
  return {
    ...data,
    receiptRows: [...rows, { id: "date", label: "Transaction date", value: formatDate(data.dateMs, { dateStyle: "medium", timeStyle: "short" }) }],
  }
}

/**
 * The receipt page's frame, shared by Sandbox and chain receipts so both modes look the same: the title, the receipt,
 * then the actions. With a block explorer the brand button opens the transaction there (white text on the brand
 * fill) and the Dashboard link steps back to secondary; without one (Sandbox, Anvil) the Dashboard link is the brand
 * button.
 */
/** Where a receipt opened from Activity goes back to (`?from=activity`, set by its rows). */
export const RECEIPT_FROM_ACTIVITY = "activity"

/**
 * The page's way back: to Activity when its row opened the receipt, else to Portfolio (its rail, a toast, a notice or a
 * link). Read after mount, so the server's HTML and the first paint agree.
 */
function useFromActivity(): boolean {
  const [fromActivity, setFromActivity] = useState(false)
  useEffect(() => {
    setFromActivity(new URLSearchParams(window.location.search).get("from") === RECEIPT_FROM_ACTIVITY)
  }, [])
  return fromActivity
}

export function ReceiptPageLayout({
  children,
  explorer,
}: {
  children: ReactNode
  explorer?: { href: string; label: string } | null
}) {
  const { t } = useTranslation()
  const fromActivity = useFromActivity()
  // Without a wallet there is no Portfolio to go back to.
  const guest = useTransactAccess() === "guest"
  const toActivity = fromActivity || guest
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col px-5 py-12 md:py-16">
      <header className="mb-6">
        <h1 className="text-[22px] font-medium leading-none tracking-[-0.03em] text-foreground md:text-[24px]">
          {t("Transaction receipt")}
        </h1>
      </header>

      {children}

      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        {explorer ? (
          <a
            href={explorer.href}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="receipt-explorer-link"
            className={primaryCtaClass({ size: "compact", className: "w-full gap-2 sm:flex-1" })}
          >
            {t(explorer.label)}
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        ) : null}
        <Link
          href={toActivity ? "/activity" : "/portfolio"}
          className={
            explorer
              ? secondaryCtaClass({ size: "compact", className: "w-full sm:flex-1" })
              : primaryCtaClass({ size: "compact", className: "w-full sm:flex-1" })
          }
        >
          {toActivity ? t("Back to activity") : t("Back to portfolio")}
        </Link>
      </div>
    </main>
  )
}
