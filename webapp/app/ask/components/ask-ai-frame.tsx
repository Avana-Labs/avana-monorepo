"use client"

import { NetworkNoticeSlot } from "@/app/components/network-mode/network-notice"

export const ASK_AI_ROOT_CLASS = "group/ask flex min-h-[calc(100dvh-3.5rem)] flex-col bg-background text-foreground max-lg:h-[calc(100dvh-3.5rem)] lg:min-h-0 lg:flex-1"

/** The thread list and the thread, filling the screen under the header: the page's own 56px header on phones; from `lg` the room the site chrome leaves. */
export const ASK_AI_MAIN_CLASS =
  "relative flex min-h-0 flex-1 w-full overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1 [@media(min-height:684px)]:min-h-[620px] lg:[@media(min-height:684px)]:min-h-0 group-data-[ask-keyboard]/ask:min-h-0"

/** The thread's column: 768 px inside its 16 px sides from 768 px up, where the words and the input line up. */
export const ASK_AI_COLUMN_CLASS = "mx-auto flex w-full max-w-[50rem] flex-1 flex-col px-4"

/** A new chat's greeting: 36 px above the input from 768px. */
export const ASK_AI_WELCOME_CLASS = "flex flex-1 items-center justify-center px-4 text-center md:mb-9 md:flex-none"

/** 24/28.8 in the body's own weight. */
export const ASK_AI_GREETING_CLASS = "mb-0 text-balance text-[24px] font-normal leading-[28.8px] tracking-[-0.01em]"

/** The input's box: white, 26 px corners, a soft three-layer shadow round it, no border or tint; in dark mode a raised surface. */
export const ASK_AI_COMPOSER_SURFACE =
  "rounded-[26px] border-transparent bg-background shadow-[0_0_0_1px_rgba(0,0,0,0.04),0_2px_8px_rgba(0,0,0,0.04),0_4px_80px_8px_rgba(0,0,0,0.024)] dark:border-border/60 dark:bg-card dark:shadow-none"

/** The box's one-line padding: with its 36 px input and 1 px edge, 52 px tall. */
export const ASK_AI_COMPOSER_LINE_PAD = "py-[7px]"

/** The input's placeholder: a light grey, a muted grey in dark mode. */
export const ASK_AI_PLACEHOLDER_CLASS = "placeholder:text-[#8f8f8f] dark:placeholder:text-[#8a8a8a]"

export function AskAIMobileNotice() {
  return (
    <div className="lg:hidden">
      <NetworkNoticeSlot connectAfterSwitch={false} />
    </div>
  )
}
