"use client"

import { splitAskAIFollowUp } from "@/app/ask/follow-up"
import { AskAIMarkdown } from "@/app/ask/components/ask-ai-markdown"
import { isPriceChartWidget, LazyAskAIPriceChart } from "@/app/ask/components/ask-ai-price-chart-lazy"
import { AskAIQuoteBlock, splitAskAIQuotes } from "@/app/ask/components/ask-ai-quote"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"

export type SharedChatMessage =
  | { role: "user"; text: string; files: number }
  | { role: "assistant"; text: string; cards: number; charts: unknown[] }

function Left({ children }: { children: string }) {
  return <p className="text-[13px] leading-5 text-muted-foreground">{children}</p>
}

export function SharedChat({ title, sharedAt, messages }: { title: string; sharedAt: number; messages: SharedChatMessage[] }) {
  const { t } = useTranslation()
  return (
    <main className="mx-auto w-full max-w-[48rem] px-4 pb-24 pt-8 sm:px-6">
      <header className="mb-8 border-b border-border pb-5">
        <h1 className="text-[20px] font-medium leading-7 tracking-[-0.01em] text-foreground [overflow-wrap:anywhere]">{title}</h1>
        {/* The server writes the date in its own time zone, the browser in the reader's. */}
        <p className="mt-1.5 text-[13px] leading-5 text-muted-foreground" suppressHydrationWarning>
          {t("A read-only copy of an Ask AI chat.")}{" "}
          {t("Shared {date}").replace("{date}", formatDate(new Date(sharedAt), { dateStyle: "medium" }))}
        </p>
      </header>
      <div className="flex flex-col gap-6 text-[15px] leading-[25px] text-foreground md:text-[16px] md:leading-[26px]">
        {messages.map((message, index) => {
          if (message.role === "user") {
            const { quotes, body } = splitAskAIQuotes(message.text)
            return (
              <div key={index} className="flex flex-col items-end gap-2" data-testid="shared-question">
                {/* Who said it, for a screen reader: the bubbles show it only by their place. */}
                <span className="sr-only">{t("You")}</span>
                <div dir="auto" className="flex max-w-[85%] flex-col gap-2 whitespace-pre-wrap rounded-2xl bg-muted px-4 py-3 [overflow-wrap:anywhere] md:max-w-[75%]">
                  {quotes.map((quote, at) => (
                    <AskAIQuoteBlock key={at} text={quote} />
                  ))}
                  {body}
                </div>
                {message.files > 0 ? <Left>{t("Attached files are not shown.")}</Left> : null}
              </div>
            )
          }
          const text = splitAskAIFollowUp(message.text).text
          const charts = message.charts.filter(isPriceChartWidget)
          if (!text.trim() && charts.length === 0 && message.cards === 0) return null
          return (
            <div key={index} className="flex min-w-0 flex-col gap-4" data-testid="shared-answer">
              <span className="sr-only">{t("Ask AI")}</span>
              {text.trim() ? <AskAIMarkdown text={text} /> : null}
              {charts.map((chart, at) => (
                <LazyAskAIPriceChart key={at} widget={chart} />
              ))}
              {message.cards > 0 ? <Left>{t("Cards are not shown in a shared chat.")}</Left> : null}
            </div>
          )
        })}
      </div>
    </main>
  )
}
