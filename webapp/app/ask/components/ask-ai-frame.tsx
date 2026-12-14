"use client"

import { NetworkNoticeSlot } from "@/app/components/network-mode/network-notice"

/**
 * The /ask page's frame, shared by the page (ask-page-client.tsx, ask-ai-page-client.tsx) and its loading states
 * (app/ask/loading.tsx, AskAILoadingBody), so the page replaces them without moving.
 */

/** The page under the site header (desktop) or under its own header (phones). */
export const ASK_AI_ROOT_CLASS = "flex min-h-[calc(100dvh-3.5rem)] flex-col bg-background text-foreground max-lg:h-[calc(100dvh-3.5rem)] lg:min-h-0 lg:flex-1"

/**
 * The thread list and the thread, filling the screen under the header: the page's own 56px header on phones; from `lg`
 * the room the site chrome leaves. Below lg the Sandbox / testnet notice sits under the phones' header, so the thread
 * takes what is left (flex-1) rather than a fixed 100dvh − 56px; from lg (header, any network notice, footer), the chrome being a window-tall column there.
 */
export const ASK_AI_MAIN_CLASS =
  "relative flex min-h-0 flex-1 w-full overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1 [@media(min-height:684px)]:min-h-[620px] lg:[@media(min-height:684px)]:min-h-0"

/** The network notice under the phones' header, as on every other page; from lg it sits under the site header. */
export function AskAIMobileNotice() {
  return (
    <div className="lg:hidden">
      <NetworkNoticeSlot connectAfterSwitch={false} />
    </div>
  )
}
