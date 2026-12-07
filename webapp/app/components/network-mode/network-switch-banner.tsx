"use client"

import { AlertTriangle, X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { finishNetworkSwitch, useNetworkSwitch } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { useSwitchNetworkMode } from "@/app/lib/network-mode/use-switch-network-mode"

/**
 * Inline banner under the header for a network switch that is slow (20 seconds) or failed (the
 * Sandbox engine did not start): Retry, a way back to the previous mode, and a dismiss button.
 */
export function NetworkSwitchBanner() {
  const pending = useNetworkSwitch()
  const { switchTo, retry } = useSwitchNetworkMode()
  const { t } = useTranslation()

  if (!pending || pending.phase === "loading") return null
  const back = pending.from && pending.from !== pending.target ? pending.from : null
  const failed = pending.phase === "failed"

  return (
    <div
      role="alert"
      data-testid="network-switch-banner"
      className="flex flex-wrap items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-900 sm:px-6 dark:text-amber-100"
    >
      <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-300" />
      <div className="min-w-0 flex-1 text-[14px] font-semibold">
        {failed ? t("Something went wrong.") : t("This is taking longer than expected.")}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={retry}
          className="inline-flex h-9 items-center justify-center rounded-full bg-amber-500 px-4 text-[13px] font-medium text-amber-950 transition-colors hover:bg-amber-500/90"
        >
          {t("Retry")}
        </button>
        {back ? (
          <button
            type="button"
            onClick={() => switchTo(back)}
            className="inline-flex h-9 items-center justify-center rounded-full border border-amber-500/40 px-4 text-[13px] font-medium transition-colors hover:bg-amber-500/10"
          >
            {t("Back to {network}").replace("{network}", networkModeFor(back).label)}
          </button>
        ) : null}
        <button
          type="button"
          onClick={finishNetworkSwitch}
          aria-label={t("Dismiss")}
          className="tap-area relative inline-flex size-9 items-center justify-center rounded-full transition-colors hover:bg-amber-500/10"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  )
}
