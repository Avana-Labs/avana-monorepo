"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { WALLET_CTA_LABEL, type WalletControlSize } from "@/app/components/wallet-control-shared"

export function WalletCtaText({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  // Never narrower than its words: on a phone the 124px cap leaves 92px inside the padding and "Get Started" needs 94px, which runs into the padding as the bare label did.
  return (
    <span className="grid justify-items-center">
      <span>{t(WALLET_CTA_LABEL[size])}</span>
    </span>
  )
}
