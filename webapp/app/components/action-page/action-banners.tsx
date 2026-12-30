"use client"

import Link from "next/link"
import { AlertTriangle, Hourglass, Info } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { pendingBody } from "@/app/lib/routers/send-messages"
import { cn } from "@/lib/utils"
import type { ActionRiskLevel } from "@/app/lib/action-system/contracts"

export function ActionRiskBanner({
  level,
  title,
  message,
  className,
}: {
  level: ActionRiskLevel
  title: string
  message: string
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <div
      data-testid="action-risk-banner"
      className={cn(
        "flex gap-3 rounded-radius-xl border px-4 py-3",
        level === "danger" && "border-danger/30 bg-danger/10 text-danger",
        level === "warning" && "border-warning/30 bg-warning/10 text-warning",
        level === "safe" && "border-success/30 bg-success/10 text-success",
        className,
      )}
    >
      <AlertTriangle
        className={cn(
          "mt-0.5 size-4 shrink-0",
          level === "danger" && "text-danger",
          level === "warning" && "text-warning",
          level === "safe" && "text-success",
        )}
      />
      <div>
        <div className="text-[15px] font-semibold">{t(title)}</div>
        <div className="mt-1 text-[13px] leading-relaxed opacity-90">{t(message)}</div>
      </div>
    </div>
  )
}

export function ActionOutcomeBanner({
  tone,
  title,
  message,
  href,
}: {
  tone: "error" | "success" | "pending" | "cancelled"
  title: string
  /** None when the title says it all (a cancel). */
  message?: string
  /** Where the send can be followed (Activity), linked after the message. */
  href?: string
}) {
  const { t } = useTranslation()
  // A send still in flight or the user's own cancel is not a warning: a quiet icon, never the triangle.
  const Icon = tone === "pending" ? Hourglass : tone === "cancelled" ? Info : AlertTriangle
  return (
    <div
      data-testid="action-outcome-banner"
      className={cn(
        "flex gap-3 rounded-radius-xl border px-4 py-3",
        tone === "error" && "border-danger/30 bg-danger/10",
        tone === "success" && "border-success/30 bg-success/10",
        (tone === "pending" || tone === "cancelled") && "border-border bg-muted/40",
      )}
    >
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", tone === "error" ? "text-danger" : tone === "success" ? "text-success" : "text-muted-foreground")}
      />
      <div>
        <div className="text-[15px] font-semibold">{t(title)}</div>
        {message ? (
          <div className="mt-1 text-[13px] text-muted-foreground">
            {/* Under its "Still pending" title the message does not say it again. */}
            {t(tone === "pending" ? pendingBody(message) : message)}
            {href ? (
              <>
                {" "}
                <Link href={href} className="text-foreground underline underline-offset-2">
                  {t("View activity")}
                </Link>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function ActionWalletToast({ message }: { message: string }) {
  const { t } = useTranslation()
  return (
    <div
      data-testid="action-wallet-toast"
      className="fixed bottom-6 left-1/2 z-[60] w-[min(calc(100vw-2rem),420px)] -translate-x-1/2 rounded-full border border-border bg-surface-raised px-4 py-3 text-center text-[13px] shadow-elev-3"
    >
      {t(message)}
    </div>
  )
}
