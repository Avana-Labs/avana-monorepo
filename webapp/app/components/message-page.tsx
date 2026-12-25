import type { ReactNode } from "react"
import { LogoUnfolds } from "@/app/components/motion/logo-unfolds"

export function MessagePage({
  title,
  text,
  note,
  testId,
  children,
}: {
  title: string
  text: string
  /** One more line under the text. */
  note?: string
  testId?: string
  children: ReactNode
}) {
  return (
    <main
      data-testid={testId}
      className="flex min-h-[calc(100dvh-12rem)] items-center justify-center bg-background px-6 py-16 text-center text-foreground"
    >
      <section className="w-full max-w-[440px]">
        <LogoUnfolds />
        <h1 className="mt-6 text-balance text-[1.25rem] font-medium leading-7 tracking-[-0.01em]">{title}</h1>
        <p className="mx-auto mt-2 max-w-[360px] text-pretty text-[15px] leading-6 text-muted-foreground">{text}</p>
        {note ? (
          <p data-testid="message-page-note" className="mx-auto max-w-[360px] text-pretty text-[15px] leading-6 text-muted-foreground">
            {note}
          </p>
        ) : null}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-3">{children}</div>
      </section>
    </main>
  )
}

export const MESSAGE_PAGE_MAIN_ACTION =
  "inline-flex h-11 items-center justify-center rounded-full bg-[hsl(var(--brand))] px-6 text-sm font-medium text-white transition hover:bg-[hsl(var(--brand))]/90"
