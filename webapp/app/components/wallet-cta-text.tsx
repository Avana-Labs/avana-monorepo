"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { WALLET_CTA_LABEL, type WalletControlSize } from "@/app/components/wallet-control-shared"

/**
 * The connect button's words: "Connect wallet", or "Connecting…" from the click until the wallet is connected (Josue,
 * 23 Dec 2026). Both words sit in one grid cell, the hidden one keeping its width, so the button is as wide as the longer
 * of the two in every language and the header never moves when the label changes.
 */
export function WalletCtaText({ size, connecting }: { size: WalletControlSize; connecting: boolean }) {
  const { t } = useTranslation()
  const connect = t(WALLET_CTA_LABEL[size])
  const busy = t("Connecting…")
  return (
    // Never narrower than its words: on a phone the 124px cap leaves 92px inside the padding and "Connect wallet"
    // needs 94px, which runs into the padding as the bare label did.
    // Centred in the cell: the shorter word sat at the left edge of the longer one's width (Josue, 24 Dec).
    <span className="grid justify-items-center">
      <span className={`col-start-1 row-start-1 ${connecting ? "invisible" : ""}`} aria-hidden={connecting}>
        {connect}
      </span>
      <span className={`col-start-1 row-start-1 ${connecting ? "" : "invisible"}`} aria-hidden={!connecting}>
        {busy}
      </span>
    </span>
  )
}
