"use client"

import { Button } from "@/components/ui/button"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useGuestChatsOffer } from "../claim-guest-threads"
import { ASK_AI_NOTICE_CLASS } from "./ask-ai-chat-dialogs"

/** After sign-in, while this browser's guest still has chats: asks once whether they move to the wallet. */
export function AskAIKeepChatsCard({ wallet }: { wallet: string }) {
  const { t } = useTranslation()
  const offer = useGuestChatsOffer(wallet)
  if (!offer) return null
  const question =
    offer.count === 1
      ? t("Keep your chat from before you signed in?")
      : t("Keep your {count} chats from before you signed in?").replace("{count}", String(offer.count))
  return (
    <div role="status" data-testid="ask-ai-keep-chats" className={ASK_AI_NOTICE_CLASS}>
      <p className="mb-0 min-w-0 flex-1 text-[14px] leading-5 text-foreground">{question}</p>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="secondary" disabled={offer.keeping} onClick={offer.notNow}>
          {t("Not now")}
        </Button>
        <Button disabled={offer.keeping} onClick={offer.keep}>
          {t("Keep")}
        </Button>
      </div>
    </div>
  )
}
