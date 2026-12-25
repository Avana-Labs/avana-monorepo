"use client"

import { NetworkNoticeSlot } from "@/app/components/network-mode/network-notice"

export const ASK_AI_ROOT_CLASS = "group/ask flex min-h-[calc(100dvh-3.5rem)] flex-col bg-background text-foreground max-lg:h-[calc(100dvh-3.5rem)] lg:min-h-0 lg:flex-1"

/** The thread list and the thread, filling the screen under the header: the page's own 56px header on phones; from `lg` the room the site chrome leaves. */
export const ASK_AI_MAIN_CLASS =
  "relative flex min-h-0 flex-1 w-full overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1 [@media(min-height:684px)]:min-h-[620px] lg:[@media(min-height:684px)]:min-h-0 group-data-[ask-keyboard]/ask:min-h-0"

export const ASK_AI_WELCOME_CLASS = "flex flex-1 items-center justify-center px-4 text-center md:mb-8 md:flex-none"

export const ASK_AI_GREETING_CLASS =
  "mb-0 text-balance text-[24px] font-normal leading-[30px] tracking-[-0.02em] md:text-[28px] md:leading-[34px]"

export function AskAIMobileNotice() {
  return (
    <div className="lg:hidden">
      <NetworkNoticeSlot connectAfterSwitch={false} />
    </div>
  )
}
