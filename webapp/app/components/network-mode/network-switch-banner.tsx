"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { finishNetworkSwitch, useNetworkSwitch } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { useSwitchNetworkMode } from "@/app/lib/network-mode/use-switch-network-mode"
import { NOTICE_LINK_CLASS, NOTICE_RANK, NoticeStrip, useTakeNoticePlace } from "@/app/components/network-mode/network-notice"

/**
 * A network switch that is slow (20 seconds) or failed (the Sandbox engine did not start): Retry, a way back to the
 * previous mode, and a dismiss button. It shows in the network notice's place and look, in place of that notice.
 */
export function NetworkSwitchBanner() {
  const pending = useNetworkSwitch()
  const { switchTo, retry } = useSwitchNetworkMode()
  const { t } = useTranslation()
  const stuck = Boolean(pending && pending.phase !== "loading")
  const shows = useTakeNoticePlace(stuck, NOTICE_RANK.networkSwitch)

  if (!pending || !shows) return null
  const back = pending.from && pending.from !== pending.target ? pending.from : null
  const failed = pending.phase === "failed"

  return (
    <NoticeStrip testId="network-switch-banner" onDismiss={finishNetworkSwitch}>
      <span role="alert" className="min-w-0 text-center text-[13px] font-medium leading-5 text-foreground">
        {failed ? t("Something went wrong.") : t("This is taking longer than expected.")}
      </span>
      <button type="button" onClick={retry} className={NOTICE_LINK_CLASS}>
        {t("Retry")}
      </button>
      {back ? (
        <button type="button" onClick={() => switchTo(back)} className={NOTICE_LINK_CLASS}>
          {t("Back to {network}").replace("{network}", networkModeFor(back).label)}
        </button>
      ) : null}
    </NoticeStrip>
  )
}
